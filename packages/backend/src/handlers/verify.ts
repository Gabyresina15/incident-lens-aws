import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { DynamoDBDocumentClient, PutCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import {
  buildEmfRecord,
  cachePk,
  DATA_TTL_SECONDS,
  incidentPk,
  type IncidentResult,
  IncidentResultSchema,
  loadBedrockConfig,
  type PipelineState,
  PipelineStateSchema,
  resultKey,
} from "@incidentlens/contracts";
import { requireEnv } from "../env";

const s3 = new S3Client({});
const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}));

async function persist(state: PipelineState, result: IncidentResult): Promise<void> {
  await s3.send(
    new PutObjectCommand({
      Bucket: requireEnv("ARTIFACTS_BUCKET"),
      Key: resultKey(state.incidentId),
      Body: JSON.stringify(IncidentResultSchema.parse(result)),
      ContentType: "application/json",
    }),
  );
  await ddb.send(
    new UpdateCommand({
      TableName: requireEnv("TABLE_NAME"),
      Key: { pk: incidentPk(state.incidentId) },
      UpdateExpression: "SET #s = :s",
      ExpressionAttributeNames: { "#s": "state" },
      ExpressionAttributeValues: { ":s": "COMPLETED" },
    }),
  );
  // Only real diagnoses are worth reusing from the cache.
  if (result.status === "DIAGNOSED") {
    await ddb.send(
      new PutCommand({
        TableName: requireEnv("TABLE_NAME"),
        Item: {
          pk: cachePk(state.cacheKey),
          incidentId: state.incidentId,
          expiresAt: Math.floor(Date.now() / 1000) + DATA_TTL_SECONDS,
        },
      }),
    );
  }
}

// STUB. To implement: check every claim against the evidence. Until then it never claims a diagnosis.
export const handler = async (event: unknown): Promise<PipelineState> => {
  const state = PipelineStateSchema.parse(event);
  await persist(state, {
    schemaVersion: "2.0",
    incidentId: state.incidentId,
    status: "INSUFFICIENT_EVIDENCE",
    createdAt: new Date().toISOString(),
    title: "Pipeline stub",
    summary: "The analysis pipeline is not implemented yet.",
    confidence: 0,
    causalGraph: { nodes: [], edges: [], rootCauseNodeId: null },
    parsedLogs: [],
    retrievedPostmortems: [],
    citations: [],
    runbook: null,
    rejectedClaims: [],
    timings: [],
    usage: { inputTokens: 0, outputTokens: 0 },
    modelId: loadBedrockConfig().modelId,
  });
  console.log(JSON.stringify(buildEmfRecord({ CitationsRejected: 0 })));
  return state;
};
