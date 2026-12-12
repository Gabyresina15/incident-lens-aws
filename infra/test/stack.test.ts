import { App } from "aws-cdk-lib";
import { Match, Template } from "aws-cdk-lib/assertions";
import { beforeAll, describe, expect, it } from "vitest";
import { loadStackConfig } from "../lib/config";
import { IncidentLensStack } from "../lib/incident-lens-stack";

// Skip esbuild bundling: these tests only look at the template.
const context = { "aws:cdk:bundling-stacks": [] };

function synth(env: Record<string, string> = {}, extraContext: Record<string, string> = {}) {
  const app = new App({ context: { ...context, ...extraContext } });
  const stack = new IncidentLensStack(app, "Test", { config: loadStackConfig(app.node, env) });
  return Template.fromStack(stack);
}

describe("IncidentLensStack", () => {
  let template: Template;
  beforeAll(() => {
    template = synth();
  });

  it("has nothing billed by the hour", () => {
    const types = Object.values(template.toJSON().Resources as Record<string, { Type: string }>).map(
      (r) => r.Type,
    );
    const banned = /^AWS::(OpenSearch|OpenSearchServerless|RDS|EC2|SageMaker|ElastiCache|ElasticLoadBalancingV2)::/;
    expect(types.filter((t) => banned.test(t))).toEqual([]);
  });

  it("runs five traced, capped Node 22 functions (4 stages + API)", () => {
    const functions = Object.values(template.findResources("AWS::Lambda::Function"));
    expect(functions).toHaveLength(5);
    for (const fn of functions) {
      expect(fn.Properties).toMatchObject({
        Runtime: "nodejs22.x",
        ReservedConcurrentExecutions: 5,
        TracingConfig: { Mode: "Active" },
      });
    }
  });

  it("uses a traced Express state machine", () => {
    template.hasResourceProperties("AWS::StepFunctions::StateMachine", {
      StateMachineType: "EXPRESS",
      TracingConfiguration: { Enabled: true },
    });
  });

  it("throttles the HTTP API at 5 RPS and exposes the routes", () => {
    template.hasResourceProperties("AWS::ApiGatewayV2::Stage", {
      DefaultRouteSettings: { ThrottlingRateLimit: 5, ThrottlingBurstLimit: 5 },
    });
    for (const RouteKey of ["POST /uploads", "POST /incidents", "GET /incidents/{id}"]) {
      template.hasResourceProperties("AWS::ApiGatewayV2::Route", { RouteKey });
    }
  });

  it("serves a private bucket through OAC", () => {
    template.resourceCountIs("AWS::CloudFront::OriginAccessControl", 1);
    for (const bucket of Object.values(template.findResources("AWS::S3::Bucket"))) {
      expect(bucket.Properties.PublicAccessBlockConfiguration).toEqual({
        BlockPublicAcls: true,
        BlockPublicPolicy: true,
        IgnorePublicAcls: true,
        RestrictPublicBuckets: true,
      });
    }
  });

  it("expires uploads and runs after 7 days, but not the runbook index", () => {
    template.hasResourceProperties("AWS::S3::Bucket", {
      LifecycleConfiguration: {
        Rules: [
          Match.objectLike({ Prefix: "uploads/", ExpirationInDays: 7 }),
          Match.objectLike({ Prefix: "runs/", ExpirationInDays: 7 }),
        ],
      },
    });
  });

  it("has an on-demand table with TTL", () => {
    template.hasResourceProperties("AWS::DynamoDB::Table", {
      BillingMode: "PAY_PER_REQUEST",
      TimeToLiveSpecification: { AttributeName: "expiresAt", Enabled: true },
    });
  });

  it("alerts at USD 10 and USD 25, with email only when configured", () => {
    const thresholds = (t: Template) =>
      Object.values(t.findResources("AWS::Budgets::Budget"))[0]!.Properties.NotificationsWithSubscribers;
    const without = thresholds(template);
    expect(without.map((n: { Notification: { Threshold: number } }) => n.Notification.Threshold)).toEqual([10, 25]);
    expect(JSON.stringify(without)).not.toContain("EMAIL");
    const withEmail = thresholds(synth({ BUDGET_ALERT_EMAIL: "alerts@example.com" }));
    expect(JSON.stringify(withEmail)).toContain("alerts@example.com");
  });

  it("never grants Bedrock or S3 on every resource", () => {
    const statements = Object.values(template.findResources("AWS::IAM::Policy")).flatMap(
      (p) => p.Properties.PolicyDocument.Statement as { Action: string | string[]; Resource: unknown }[],
    );
    const wildcard = statements.filter((s) => s.Resource === "*").flatMap((s) => [s.Action].flat());
    expect(wildcard.filter((a) => /^(bedrock|s3|dynamodb|states|lambda):/.test(a))).toEqual([]);
  });

  it("grants only object reads and writes on S3", () => {
    const actions = Object.values(template.findResources("AWS::IAM::Policy"))
      .flatMap((p) => p.Properties.PolicyDocument.Statement as { Action: string | string[] }[])
      .flatMap((s) => [s.Action].flat())
      .filter((a) => a.startsWith("s3:"));
    expect([...new Set(actions)].sort()).toEqual(["s3:GetObject", "s3:PutObject"]);
  });

  it("takes model settings from config and can drop reserved concurrency", () => {
    const t = synth({ BEDROCK_MODEL_ID: "us.amazon.nova-pro-v1:0", RESERVED_CONCURRENCY: "none" });
    expect(JSON.stringify(t.toJSON())).toContain("inference-profile/us.amazon.nova-pro-v1:0");
    for (const fn of Object.values(t.findResources("AWS::Lambda::Function"))) {
      expect(fn.Properties.ReservedConcurrentExecutions).toBeUndefined();
    }
  });
});

describe("ENABLE_CLOUDFRONT=false", () => {
  let template: Template;
  let spaBucketId: string;
  let websiteUrl: unknown;
  beforeAll(() => {
    template = synth({ ENABLE_CLOUDFRONT: "false" });
    const websites = template.findResources("AWS::S3::Bucket", {
      Properties: { WebsiteConfiguration: { IndexDocument: "index.html", ErrorDocument: "index.html" } },
    });
    expect(Object.keys(websites)).toHaveLength(1);
    spaBucketId = Object.keys(websites)[0]!;
    websiteUrl = { "Fn::GetAtt": [spaBucketId, "WebsiteURL"] };
  });

  it("synthesizes without CloudFront and exposes the S3 website URL", () => {
    template.resourceCountIs("AWS::CloudFront::Distribution", 0);
    template.resourceCountIs("AWS::CloudFront::OriginAccessControl", 0);
    expect(template.findOutputs("SiteUrl").SiteUrl?.Value).toEqual(websiteUrl);
    expect(template.findOutputs("DistributionId")).toEqual({});
  });

  it("is also switched off by CDK context, which wins over the environment", () => {
    const t = synth({ ENABLE_CLOUDFRONT: "true" }, { ENABLE_CLOUDFRONT: "false" });
    t.resourceCountIs("AWS::CloudFront::Distribution", 0);
  });

  it("makes only the SPA bucket public, readable over plain HTTP", () => {
    const policies = Object.values(template.findResources("AWS::S3::BucketPolicy")).map((p) => ({
      bucket: p.Properties.Bucket.Ref as string,
      statements: p.Properties.PolicyDocument.Statement as { Effect: string; Action: unknown }[],
    }));
    const spa = policies.find((p) => p.bucket === spaBucketId)!;
    // A single Allow s3:GetObject, and no HTTPS-only Deny that would block the website endpoint.
    expect(spa.statements).toEqual([
      expect.objectContaining({ Effect: "Allow", Action: "s3:GetObject", Principal: { AWS: "*" } }),
    ]);
    for (const [id, bucket] of Object.entries(template.findResources("AWS::S3::Bucket"))) {
      const isSpa = id === spaBucketId;
      expect(bucket.Properties.PublicAccessBlockConfiguration).toMatchObject({
        BlockPublicPolicy: !isSpa,
        RestrictPublicBuckets: !isSpa,
      });
    }
  });

  it("allows the website and the local dev server in both CORS configurations", () => {
    const origins = [websiteUrl, "http://localhost:5173"];
    template.hasResourceProperties("AWS::ApiGatewayV2::Api", {
      CorsConfiguration: { AllowOrigins: origins },
    });
    template.hasResourceProperties("AWS::S3::Bucket", {
      CorsConfiguration: { CorsRules: [Match.objectLike({ AllowedOrigins: origins })] },
    });
  });

  it("rejects values other than true or false", () => {
    expect(() => synth({ ENABLE_CLOUDFRONT: "no" })).toThrow(/ENABLE_CLOUDFRONT/);
  });
});
