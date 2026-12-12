import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { S3Client } from "@aws-sdk/client-s3";
import { SFNClient, StartExecutionCommand } from "@aws-sdk/client-sfn";
import { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import { createPresignedPost } from "@aws-sdk/s3-presigned-post";
import {
  type BedrockConfig,
  type BedrockPort,
  MAX_UPLOAD_BYTES,
  type PipelineState,
  UPLOAD_URL_TTL_SECONDS,
} from "@incidentlens/contracts";
import { AwsBedrockPort } from "../bedrock/aws-bedrock-port";
import { HeuristicMockBedrockPort } from "../bedrock/mock";
import { requireEnv } from "../env";
import type { LogSink } from "../observability/emf";
import { traced } from "../observability/xray";
import { type ObjectStore, S3ObjectStore } from "./store";
import { DynamoTable, type Table } from "./table";

/** Everything a pipeline stage touches. Tests and evals pass in-memory implementations. */
export interface PipelineDeps {
  store: ObjectStore;
  table: Table;
  bedrock: BedrockPort;
  /** Configuration of `bedrock`. */
  config: BedrockConfig;
  now: () => number;
  log: LogSink;
}

export interface ApiDeps extends PipelineDeps {
  presignUpload(key: string, contentType: string): Promise<{ url: string; fields: Record<string, string> }>;
  startExecution(state: PipelineState): Promise<void>;
}

function createAwsDeps(): ApiDeps {
  const s3 = new S3Client({});
  const sfn = new SFNClient({});
  const bucket = requireEnv("ARTIFACTS_BUCKET");
  const bedrock = process.env.BEDROCK_MOCK === "1" ? new HeuristicMockBedrockPort() : new AwsBedrockPort();
  return {
    store: new S3ObjectStore(bucket, s3),
    table: new DynamoTable(requireEnv("TABLE_NAME"), DynamoDBDocumentClient.from(new DynamoDBClient({}))),
    bedrock,
    config: bedrock.config,
    now: Date.now,
    log: (line) => console.log(line),
    presignUpload: (key, contentType) =>
      createPresignedPost(s3, {
        Bucket: bucket,
        Key: key,
        Conditions: [
          ["content-length-range", 1, MAX_UPLOAD_BYTES],
          ["eq", "$Content-Type", contentType],
        ],
        Fields: { "Content-Type": contentType },
        Expires: UPLOAD_URL_TTL_SECONDS,
      }),
    startExecution: (state) =>
      traced("StepFunctions.StartExecution", async () => {
        await sfn.send(
          new StartExecutionCommand({
            stateMachineArn: requireEnv("STATE_MACHINE_ARN"),
            name: state.incidentId,
            input: JSON.stringify(state),
          }),
        );
      }),
  };
}

let cached: ApiDeps | undefined;

/** Built on first use and kept for the lifetime of the warm container. */
export const getDeps = (): ApiDeps => (cached ??= createAwsDeps());
