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

  it("alarms on failed or timed-out runs and publishes to the alerts topic", () => {
    template.resourceCountIs("AWS::CloudWatch::Alarm", 1);
    template.hasResourceProperties("AWS::CloudWatch::Alarm", {
      Threshold: 1,
      TreatMissingData: "notBreaching",
      AlarmActions: [{ Ref: Match.stringLikeRegexp("BudgetAlerts") }],
    });
    const metrics = JSON.stringify(Object.values(template.findResources("AWS::CloudWatch::Alarm"))[0]);
    expect(metrics).toContain("ExecutionsFailed");
    expect(metrics).toContain("ExecutionsTimedOut");
    expect(JSON.stringify(template.findResources("AWS::SNS::TopicPolicy"))).toContain("cloudwatch.amazonaws.com");
    template.resourceCountIs("AWS::SNS::Subscription", 0);
    synth({ BUDGET_ALERT_EMAIL: "alerts@example.com" }).hasResourceProperties("AWS::SNS::Subscription", {
      Protocol: "email",
      Endpoint: "alerts@example.com",
    });
  });

  it("records why a run failed and lets the API see the index version", () => {
    const definition = JSON.stringify(template.findResources("AWS::StepFunctions::StateMachine"));
    expect(definition).toContain("$.error.Error");
    const policies = Object.entries(template.findResources("AWS::IAM::Policy")).filter(([id]) => id.startsWith("ApiRole"));
    expect(JSON.stringify(policies)).toContain("runbooks-index.json");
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

describe("LLM_PROVIDER=bedrock (default)", () => {
  it("synthesizes the same template whether or not the Gemini settings are present", () => {
    const explicit = synth({
      LLM_PROVIDER: "bedrock",
      GEMINI_MODEL_ID: "gemini-3.8-flash",
      GEMINI_SECRET_NAME: "incidentlens/gemini-api-key",
      GEMINI_API_KEY: "not-a-real-key",
    });
    const json = explicit.toJSON();
    expect(json).toEqual(synth().toJSON());
    expect(JSON.stringify(json)).not.toMatch(/GEMINI|LLM_PROVIDER|secretsmanager|not-a-real-key/);
  });

  it("rejects unknown providers", () => {
    expect(() => synth({ LLM_PROVIDER: "openai" })).toThrow(/LLM_PROVIDER/);
  });
});

describe("LLM_PROVIDER=gemini", () => {
  const secretName = "incidentlens/gemini-api-key";
  let template: Template;
  beforeAll(() => {
    template = synth(
      { GEMINI_API_KEY: "not-a-real-key" },
      { LLM_PROVIDER: "gemini", GEMINI_SECRET_NAME: secretName },
    );
  });

  /** Logical ids look like VisionFunction1A2B3C4D. */
  const byFunction = () =>
    Object.fromEntries(
      Object.entries(template.findResources("AWS::Lambda::Function")).map(([id, fn]) => [
        id.slice(0, id.indexOf("Function")),
        fn.Properties.Environment.Variables as Record<string, unknown>,
      ]),
    );

  it("gives every function the model IDs, and only the model callers the secret name", () => {
    const env = byFunction();
    expect(Object.keys(env).sort()).toEqual(["Api", "Diagnose", "Retrieve", "Verify", "Vision"]);
    for (const variables of Object.values(env)) {
      expect(variables).toMatchObject({
        LLM_PROVIDER: "gemini",
        GEMINI_MODEL_ID: "gemini-3.5-flash-lite",
        GEMINI_EMBED_MODEL_ID: "gemini-embedding-2",
      });
    }
    for (const name of ["Vision", "Retrieve", "Diagnose"]) expect(env[name]!.GEMINI_SECRET_NAME).toBe(secretName);
    for (const name of ["Api", "Verify"]) expect(env[name]!.GEMINI_SECRET_NAME).toBeUndefined();
  });

  it("grants GetSecretValue on that secret only, to those three roles only", () => {
    const grants = Object.values(template.findResources("AWS::IAM::Policy")).flatMap((policy) =>
      (policy.Properties.PolicyDocument.Statement as { Action: string | string[]; Resource: unknown }[])
        .filter((s) => [s.Action].flat().some((a) => a.startsWith("secretsmanager:")))
        .map((s) => ({ roles: policy.Properties.Roles as { Ref: string }[], ...s })),
    );
    expect(grants.map((g) => g.roles[0]!.Ref.slice(0, g.roles[0]!.Ref.indexOf("Role"))).sort()).toEqual([
      "Diagnose",
      "Retrieve",
      "Vision",
    ]);
    for (const grant of grants) {
      expect(grant.Action).toBe("secretsmanager:GetSecretValue");
      expect(grant.Resource).toEqual({
        "Fn::Join": [
          "",
          [
            "arn:",
            { Ref: "AWS::Partition" },
            ":secretsmanager:",
            { Ref: "AWS::Region" },
            ":",
            { Ref: "AWS::AccountId" },
            `:secret:${secretName}*`,
          ],
        ],
      });
    }
  });

  it("never creates the secret or embeds a key", () => {
    template.resourceCountIs("AWS::SecretsManager::Secret", 0);
    expect(JSON.stringify(template.toJSON())).not.toContain("not-a-real-key");
  });

  it.each([
    [{}, /requires GEMINI_SECRET_NAME/],
    [{ GEMINI_SECRET_NAME: "AIzaNotARealKey" }, /looks like an API key/],
    [{ GEMINI_SECRET_NAME: "incidentlens/*" }, /secret name/],
    [{ GEMINI_SECRET_NAME: "arn:aws:secretsmanager:us-east-2:x:secret:y" }, /secret name/],
  ])("fails synth with a clear message for %j", (env: Record<string, string>, message) => {
    expect(() => synth({ LLM_PROVIDER: "gemini", ...env })).toThrow(message);
  });
});
