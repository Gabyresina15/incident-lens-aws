import { fileURLToPath } from "node:url";
import {
  DATA_TTL_DAYS,
  MAX_UPLOAD_BYTES,
  METRIC_DIMENSIONS,
  METRIC_NAMESPACE,
  type MetricName,
  RUNBOOKS_INDEX_KEY,
  RUNS_PREFIX,
  TABLE_PARTITION_KEY,
  TABLE_TTL_ATTRIBUTE,
  UPLOADS_PREFIX,
} from "@incidentlens/contracts";
import { Aws, CfnOutput, Duration, RemovalPolicy, Stack, type StackProps } from "aws-cdk-lib";
import * as apigw from "aws-cdk-lib/aws-apigatewayv2";
import { HttpLambdaIntegration } from "aws-cdk-lib/aws-apigatewayv2-integrations";
import { CfnBudget } from "aws-cdk-lib/aws-budgets";
import * as cloudfront from "aws-cdk-lib/aws-cloudfront";
import { S3BucketOrigin } from "aws-cdk-lib/aws-cloudfront-origins";
import * as cloudwatch from "aws-cdk-lib/aws-cloudwatch";
import * as cloudwatchActions from "aws-cdk-lib/aws-cloudwatch-actions";
import * as dynamodb from "aws-cdk-lib/aws-dynamodb";
import * as iam from "aws-cdk-lib/aws-iam";
import * as lambda from "aws-cdk-lib/aws-lambda";
import { NodejsFunction } from "aws-cdk-lib/aws-lambda-nodejs";
import * as logs from "aws-cdk-lib/aws-logs";
import * as s3 from "aws-cdk-lib/aws-s3";
import * as sns from "aws-cdk-lib/aws-sns";
import * as subscriptions from "aws-cdk-lib/aws-sns-subscriptions";
import * as sfn from "aws-cdk-lib/aws-stepfunctions";
import * as tasks from "aws-cdk-lib/aws-stepfunctions-tasks";
import type { Construct } from "constructs";
import { invokeModelStatements } from "./bedrock-policy";
import type { StackConfig } from "./config";

/** Vite dev server, allowed only while the SPA is served from S3 website hosting. */
const DEV_ORIGIN = "http://localhost:5173";

const repoPath = (path: string) => fileURLToPath(new URL(`../../${path}`, import.meta.url));

export interface IncidentLensStackProps extends StackProps {
  config: StackConfig;
}

export class IncidentLensStack extends Stack {
  constructor(scope: Construct, id: string, props: IncidentLensStackProps) {
    super(scope, id, props);
    const { bedrock, budgetAlertEmail, reservedConcurrency, enableCloudFront, gemini } = props.config;

    // ---------- Static site ----------
    const spaBucket = new s3.Bucket(this, "SpaBucket", {
      encryption: s3.BucketEncryption.S3_MANAGED,
      ...(enableCloudFront
        ? { blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL, enforceSSL: true }
        : {
            // No enforceSSL here: S3 website endpoints only speak HTTP, so it would deny every visit.
            websiteIndexDocument: "index.html",
            websiteErrorDocument: "index.html",
            publicReadAccess: true,
            blockPublicAccess: s3.BlockPublicAccess.BLOCK_ACLS_ONLY,
          }),
    });

    const distribution = enableCloudFront
      ? new cloudfront.Distribution(this, "Distribution", {
          defaultRootObject: "index.html",
          priceClass: cloudfront.PriceClass.PRICE_CLASS_100,
          defaultBehavior: {
            origin: S3BucketOrigin.withOriginAccessControl(spaBucket),
            viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
            responseHeadersPolicy: cloudfront.ResponseHeadersPolicy.SECURITY_HEADERS,
          },
          // SPA routing: S3 answers 403 for unknown keys.
          errorResponses: [403, 404].map((httpStatus) => ({
            httpStatus,
            responseHttpStatus: 200,
            responsePagePath: "/index.html",
            ttl: Duration.seconds(0),
          })),
        })
      : undefined;

    const siteUrl = distribution
      ? `https://${distribution.distributionDomainName}`
      : spaBucket.bucketWebsiteUrl;
    const allowedOrigins = distribution ? [siteUrl] : [siteUrl, DEV_ORIGIN];

    // ---------- Data ----------
    const artifacts = new s3.Bucket(this, "ArtifactsBucket", {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      cors: [
        { allowedMethods: [s3.HttpMethods.POST], allowedOrigins, allowedHeaders: ["*"] },
      ],
      // Scoped by prefix so runbooks-index.json never expires.
      lifecycleRules: [UPLOADS_PREFIX, RUNS_PREFIX].map((prefix) => ({
        prefix,
        expiration: Duration.days(DATA_TTL_DAYS),
        abortIncompleteMultipartUploadAfter: Duration.days(1),
      })),
    });

    const table = new dynamodb.Table(this, "Table", {
      partitionKey: { name: TABLE_PARTITION_KEY, type: dynamodb.AttributeType.STRING },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      timeToLiveAttribute: TABLE_TTL_ATTRIBUTE,
      removalPolicy: RemovalPolicy.DESTROY,
    });

    // ---------- Functions ----------
    const bedrockEnv = {
      BEDROCK_REGION: bedrock.region,
      BEDROCK_MODEL_ID: bedrock.modelId,
      BEDROCK_EMBED_MODEL_ID: bedrock.embedModelId,
    };
    // Every function gets the model IDs (the API keys its cache on them, Verify stamps them on the result).
    // Empty with Bedrock, so that template stays as it was.
    const providerEnv: Record<string, string> = gemini
      ? {
          LLM_PROVIDER: "gemini",
          GEMINI_MODEL_ID: gemini.modelId,
          GEMINI_EMBED_MODEL_ID: gemini.embedModelId,
        }
      : {};

    const createFunction = (
      name: string,
      handlerFile: string,
      options: { timeout: Duration; memorySize: number; environment?: Record<string, string> },
    ) => {
      const logGroup = new logs.LogGroup(this, `${name}Logs`, {
        retention: logs.RetentionDays.ONE_WEEK,
        removalPolicy: RemovalPolicy.DESTROY,
      });
      // Own role instead of AWSLambdaBasicExecutionRole: logs only to its own group.
      const role = new iam.Role(this, `${name}Role`, {
        assumedBy: new iam.ServicePrincipal("lambda.amazonaws.com"),
      });
      logGroup.grantWrite(role);
      return new NodejsFunction(this, `${name}Function`, {
        entry: repoPath(`packages/backend/src/handlers/${handlerFile}.ts`),
        projectRoot: repoPath(""),
        depsLockFilePath: repoPath("package-lock.json"),
        runtime: lambda.Runtime.NODEJS_22_X,
        architecture: lambda.Architecture.ARM_64,
        tracing: lambda.Tracing.ACTIVE,
        reservedConcurrentExecutions: reservedConcurrency,
        role,
        logGroup,
        timeout: options.timeout,
        memorySize: options.memorySize,
        environment: {
          ...bedrockEnv,
          ...providerEnv,
          ARTIFACTS_BUCKET: artifacts.bucketName,
          TABLE_NAME: table.tableName,
          ...options.environment,
        },
        bundling: { minify: true, externalModules: [] },
      });
    };

    // Only the three functions that call a model learn where the API key is.
    const secretEnv: Record<string, string> = gemini ? { GEMINI_SECRET_NAME: gemini.secretName } : {};

    const vision = createFunction("Vision", "vision", {
      timeout: Duration.seconds(60),
      memorySize: 1024,
      environment: secretEnv,
    });
    const retrieve = createFunction("Retrieve", "retrieve", {
      timeout: Duration.seconds(30),
      memorySize: 512,
      environment: { RUNBOOKS_INDEX_KEY, ...secretEnv },
    });
    const diagnose = createFunction("Diagnose", "diagnose", {
      timeout: Duration.seconds(90),
      memorySize: 512,
      environment: secretEnv,
    });
    const verify = createFunction("Verify", "verify", { timeout: Duration.seconds(30), memorySize: 512 });

    // Explicit object actions: CDK's grantRead/grantPut would also allow listing the bucket.
    const allowObjects = (fn: lambda.IFunction, action: "s3:GetObject" | "s3:PutObject", keys: string) =>
      fn.addToRolePolicy(
        new iam.PolicyStatement({ actions: [action], resources: [artifacts.arnForObjects(keys)] }),
      );

    for (const fn of [vision, retrieve, diagnose, verify]) {
      allowObjects(fn, "s3:GetObject", `${RUNS_PREFIX}*`);
      allowObjects(fn, "s3:PutObject", `${RUNS_PREFIX}*`);
    }
    allowObjects(vision, "s3:GetObject", `${UPLOADS_PREFIX}*`);
    allowObjects(verify, "s3:GetObject", `${UPLOADS_PREFIX}*`);
    allowObjects(retrieve, "s3:GetObject", RUNBOOKS_INDEX_KEY);
    table.grant(verify, "dynamodb:PutItem", "dynamodb:UpdateItem");

    const grantModel = (fn: lambda.IFunction, modelId: string) => {
      for (const statement of invokeModelStatements(bedrock.region, modelId)) {
        fn.addToRolePolicy(statement);
      }
    };
    grantModel(vision, bedrock.modelId);
    grantModel(retrieve, bedrock.embedModelId);
    grantModel(diagnose, bedrock.modelId);

    if (gemini) {
      // The trailing * covers the random suffix Secrets Manager appends to the ARN.
      const readApiKey = new iam.PolicyStatement({
        actions: ["secretsmanager:GetSecretValue"],
        resources: [
          `arn:${Aws.PARTITION}:secretsmanager:${Aws.REGION}:${Aws.ACCOUNT_ID}:secret:${gemini.secretName}*`,
        ],
      });
      for (const fn of [vision, retrieve, diagnose]) fn.addToRolePolicy(readApiKey);
    }

    // ---------- Orchestration ----------
    const markFailed = new tasks.DynamoUpdateItem(this, "MarkFailed", {
      table,
      key: {
        [TABLE_PARTITION_KEY]: tasks.DynamoAttributeValue.fromString(
          sfn.JsonPath.format("INCIDENT#{}", sfn.JsonPath.stringAt("$.incidentId")),
        ),
      },
      updateExpression: "SET #s = :failed, #e = :error",
      expressionAttributeNames: { "#s": "state", "#e": "error" },
      expressionAttributeValues: {
        ":failed": tasks.DynamoAttributeValue.fromString("FAILED"),
        // The error name only (never the cause), so the API can explain a truncated answer.
        ":error": tasks.DynamoAttributeValue.fromString(sfn.JsonPath.stringAt("$.error.Error")),
      },
    }).next(new sfn.Fail(this, "PipelineFailed"));

    const step = (name: string, fn: lambda.IFunction) => {
      const task = new tasks.LambdaInvoke(this, name, { lambdaFunction: fn, payloadResponseOnly: true });
      task.addRetry({
        errors: ["Lambda.TooManyRequestsException"],
        interval: Duration.seconds(1),
        backoffRate: 2,
        maxAttempts: 4,
      });
      task.addCatch(markFailed, { resultPath: "$.error" });
      return task;
    };

    const stateMachine = new sfn.StateMachine(this, "Pipeline", {
      stateMachineType: sfn.StateMachineType.EXPRESS,
      definitionBody: sfn.DefinitionBody.fromChainable(
        step("Vision", vision)
          .next(step("Retrieve", retrieve))
          .next(step("Diagnose", diagnose))
          .next(step("Verify", verify)),
      ),
      timeout: Duration.minutes(5),
      tracingEnabled: true,
      logs: {
        destination: new logs.LogGroup(this, "PipelineLogs", {
          retention: logs.RetentionDays.ONE_WEEK,
          removalPolicy: RemovalPolicy.DESTROY,
        }),
        level: sfn.LogLevel.ERROR,
        includeExecutionData: false,
      },
    });

    // ---------- API ----------
    const api = createFunction("Api", "api", {
      timeout: Duration.seconds(15),
      memorySize: 512,
      environment: { STATE_MACHINE_ARN: stateMachine.stateMachineArn },
    });
    for (const keys of [`${UPLOADS_PREFIX}*`, `${RUNS_PREFIX}*`]) {
      allowObjects(api, "s3:GetObject", keys);
      allowObjects(api, "s3:PutObject", keys);
    }
    // HeadObject only: the index version is part of the result cache key.
    allowObjects(api, "s3:GetObject", RUNBOOKS_INDEX_KEY);
    table.grant(api, "dynamodb:GetItem", "dynamodb:PutItem");
    stateMachine.grantStartExecution(api);

    const httpApi = new apigw.HttpApi(this, "HttpApi", {
      createDefaultStage: false,
      corsPreflight: {
        allowOrigins: allowedOrigins,
        allowMethods: [apigw.CorsHttpMethod.GET, apigw.CorsHttpMethod.POST],
        allowHeaders: ["content-type"],
      },
    });
    const integration = new HttpLambdaIntegration("ApiIntegration", api);
    httpApi.addRoutes({ path: "/uploads", methods: [apigw.HttpMethod.POST], integration });
    httpApi.addRoutes({ path: "/incidents", methods: [apigw.HttpMethod.POST], integration });
    httpApi.addRoutes({ path: "/incidents/{id}", methods: [apigw.HttpMethod.GET], integration });
    const stage = new apigw.HttpStage(this, "DefaultStage", {
      httpApi,
      autoDeploy: true,
      throttle: { rateLimit: 5, burstLimit: 5 },
    });

    // ---------- Observability ----------
    const metric = (metricName: MetricName, statistic: string) =>
      new cloudwatch.Metric({
        namespace: METRIC_NAMESPACE,
        metricName,
        dimensionsMap: { ...METRIC_DIMENSIONS },
        statistic,
        period: Duration.minutes(5),
        label: `${metricName} ${statistic}`,
      });
    const graph = (title: string, left: cloudwatch.IMetric[]) =>
      new cloudwatch.GraphWidget({ title, left, width: 8 });
    const latency = (name: MetricName) => graph(name, [metric(name, "p50"), metric(name, "p95")]);

    const dashboard = new cloudwatch.Dashboard(this, "Dashboard", {
      widgets: [
        [latency("VisionMs"), latency("RagMs"), latency("ConverseMs")],
        [
          graph("Tokens", [metric("Tokens", "Sum")]),
          graph("RrfScore", [metric("RrfScore", "Average")]),
          graph("CitationsRejected", [metric("CitationsRejected", "Sum")]),
        ],
      ],
    });

    // ---------- Alerts (failed runs, and account-wide cost) ----------
    const alerts = new sns.Topic(this, "BudgetAlerts", { enforceSSL: true });
    alerts.addToResourcePolicy(
      new iam.PolicyStatement({
        principals: [new iam.ServicePrincipal("budgets.amazonaws.com")],
        actions: ["sns:Publish"],
        resources: [alerts.topicArn],
        conditions: { StringEquals: { "aws:SourceAccount": this.account } },
      }),
    );
    if (budgetAlertEmail) alerts.addSubscription(new subscriptions.EmailSubscription(budgetAlertEmail));

    alerts.addToResourcePolicy(
      new iam.PolicyStatement({
        principals: [new iam.ServicePrincipal("cloudwatch.amazonaws.com")],
        actions: ["sns:Publish"],
        resources: [alerts.topicArn],
        conditions: { StringEquals: { "aws:SourceAccount": this.account } },
      }),
    );
    const period = Duration.minutes(5);
    new cloudwatch.Alarm(this, "PipelineFailures", {
      alarmDescription: "An IncidentLens analysis failed or timed out",
      metric: new cloudwatch.MathExpression({
        expression: "FILL(failed, 0) + FILL(timedOut, 0)",
        usingMetrics: { failed: stateMachine.metricFailed({ period }), timedOut: stateMachine.metricTimedOut({ period }) },
        period,
      }),
      threshold: 1,
      evaluationPeriods: 1,
      comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
      treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
    }).addAlarmAction(new cloudwatchActions.SnsAction(alerts));

    const subscribers = [
      { subscriptionType: "SNS", address: alerts.topicArn },
      ...(budgetAlertEmail ? [{ subscriptionType: "EMAIL", address: budgetAlertEmail }] : []),
    ];
    new CfnBudget(this, "MonthlyBudget", {
      budget: { budgetType: "COST", timeUnit: "MONTHLY", budgetLimit: { amount: 25, unit: "USD" } },
      notificationsWithSubscribers: [10, 25].map((threshold) => ({
        notification: {
          notificationType: "ACTUAL",
          comparisonOperator: "GREATER_THAN",
          threshold,
          thresholdType: "ABSOLUTE_VALUE",
        },
        subscribers,
      })),
    });

    // ---------- Outputs ----------
    const outputs: Record<string, string> = {
      SiteUrl: siteUrl,
      ApiUrl: stage.url,
      ...(distribution && { DistributionId: distribution.distributionId }),
      SpaBucketName: spaBucket.bucketName,
      ArtifactsBucketName: artifacts.bucketName,
      TableName: table.tableName,
      DashboardName: dashboard.dashboardName,
      BudgetAlertsTopicArn: alerts.topicArn,
      MaxUploadBytes: String(MAX_UPLOAD_BYTES),
    };
    for (const [name, value] of Object.entries(outputs)) new CfnOutput(this, name, { value });
  }
}
