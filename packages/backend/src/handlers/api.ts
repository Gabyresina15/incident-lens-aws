import { createHash, randomUUID } from "node:crypto";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { SFNClient, StartExecutionCommand } from "@aws-sdk/client-sfn";
import { DynamoDBDocumentClient, GetCommand, PutCommand } from "@aws-sdk/lib-dynamodb";
import { createPresignedPost } from "@aws-sdk/s3-presigned-post";
import {
  cachePk,
  DATA_TTL_SECONDS,
  incidentPk,
  type IncidentInput,
  IncidentIdSchema,
  IncidentInputSchema,
  IncidentResultSchema,
  loadBedrockConfig,
  MAX_UPLOAD_BYTES,
  type PipelineState,
  resultKey,
  RUNS_PREFIX,
  UPLOAD_URL_TTL_SECONDS,
  UploadRequestSchema,
  UPLOADS_PREFIX,
} from "@incidentlens/contracts";
import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2 } from "aws-lambda";
import { requireEnv } from "../env";

const s3 = new S3Client({});
const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const sfn = new SFNClient({});

/** After this long a PROCESSING record means the execution died without reporting. */
const STALE_AFTER_MS = 6 * 60 * 1000;

const json = (statusCode: number, body: unknown): APIGatewayProxyStructuredResultV2 => ({
  statusCode,
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});

function parseBody(event: APIGatewayProxyEventV2): unknown {
  const raw = event.isBase64Encoded ? Buffer.from(event.body ?? "", "base64").toString("utf8") : event.body;
  try {
    return JSON.parse(raw ?? "");
  } catch {
    return undefined;
  }
}

const nowSeconds = () => Math.floor(Date.now() / 1000);

/** TTL deletion is lazy, so expired items are ignored here too. */
async function getItem(pk: string) {
  const { Item } = await ddb.send(new GetCommand({ TableName: requireEnv("TABLE_NAME"), Key: { pk } }));
  return Item && Number(Item.expiresAt) > nowSeconds() ? Item : undefined;
}

async function readObject(key: string): Promise<Uint8Array | undefined> {
  try {
    const out = await s3.send(new GetObjectCommand({ Bucket: requireEnv("ARTIFACTS_BUCKET"), Key: key }));
    return await out.Body?.transformToByteArray();
  } catch (error) {
    // Without s3:ListBucket a missing key is reported as AccessDenied.
    if (error instanceof Error && ["NoSuchKey", "AccessDenied"].includes(error.name)) return undefined;
    throw error;
  }
}

async function createUpload(body: unknown) {
  const request = UploadRequestSchema.safeParse(body);
  if (!request.success) return json(400, { error: "Invalid upload request" });
  const key = `${UPLOADS_PREFIX}${randomUUID()}/${request.data.fileName}`;
  const { url, fields } = await createPresignedPost(s3, {
    Bucket: requireEnv("ARTIFACTS_BUCKET"),
    Key: key,
    Conditions: [
      ["content-length-range", 1, MAX_UPLOAD_BYTES],
      ["eq", "$Content-Type", request.data.contentType],
    ],
    Fields: { "Content-Type": request.data.contentType },
    Expires: UPLOAD_URL_TTL_SECONDS,
  });
  return json(201, { key, url, fields, maxBytes: MAX_UPLOAD_BYTES, expiresInSeconds: UPLOAD_URL_TTL_SECONDS });
}

/** SHA-256 over the request, the uploaded bytes and the models, so a model change misses the cache. */
async function computeCacheKey(input: IncidentInput): Promise<string | undefined> {
  const hash = createHash("sha256");
  const { modelId, embedModelId } = loadBedrockConfig();
  const { logsKey, screenshotKey, title, service, description, occurredAt, logs } = input;
  hash.update(JSON.stringify([modelId, embedModelId, title, service, description, occurredAt, logs]));
  for (const key of [logsKey, screenshotKey]) {
    if (!key) {
      hash.update("-");
      continue;
    }
    const bytes = await readObject(key);
    if (!bytes) return undefined;
    hash.update(createHash("sha256").update(bytes).digest());
  }
  return hash.digest("hex");
}

async function createIncident(body: unknown) {
  const input = IncidentInputSchema.safeParse(body);
  if (!input.success) return json(400, { error: "Invalid incident input" });

  const cacheKey = await computeCacheKey(input.data);
  if (!cacheKey) return json(400, { error: "Referenced upload not found" });

  const cached = await getItem(cachePk(cacheKey));
  if (cached) return json(200, { incidentId: cached.incidentId, state: "COMPLETED", cacheHit: true });

  const incidentId = `inc_${randomUUID()}`;
  const inputKey = `${RUNS_PREFIX}${incidentId}/input.json`;
  await s3.send(
    new PutObjectCommand({
      Bucket: requireEnv("ARTIFACTS_BUCKET"),
      Key: inputKey,
      Body: JSON.stringify(input.data),
      ContentType: "application/json",
    }),
  );
  await ddb.send(
    new PutCommand({
      TableName: requireEnv("TABLE_NAME"),
      Item: {
        pk: incidentPk(incidentId),
        state: "PROCESSING",
        createdAt: Date.now(),
        expiresAt: nowSeconds() + DATA_TTL_SECONDS,
      },
    }),
  );
  const state: PipelineState = { incidentId, inputKey, cacheKey };
  await sfn.send(
    new StartExecutionCommand({
      stateMachineArn: requireEnv("STATE_MACHINE_ARN"),
      name: incidentId,
      input: JSON.stringify(state),
    }),
  );
  return json(202, { incidentId, state: "PROCESSING", cacheHit: false });
}

async function getIncident(id: string | undefined) {
  const incidentId = IncidentIdSchema.safeParse(id);
  if (!incidentId.success) return json(404, { error: "Not found" });
  const item = await getItem(incidentPk(incidentId.data));
  if (!item) return json(404, { error: "Not found" });

  const base = { incidentId: incidentId.data };
  if (item.state === "COMPLETED") {
    const bytes = await readObject(resultKey(incidentId.data));
    if (!bytes) return json(404, { error: "Result expired" });
    const result = IncidentResultSchema.parse(JSON.parse(Buffer.from(bytes).toString("utf8")));
    return json(200, { ...base, state: "COMPLETED", result });
  }
  if (item.state === "FAILED" || Date.now() - Number(item.createdAt) > STALE_AFTER_MS) {
    return json(200, { ...base, state: "FAILED", error: "Analysis failed" });
  }
  return json(200, { ...base, state: "PROCESSING" });
}

export const handler = async (event: APIGatewayProxyEventV2): Promise<APIGatewayProxyStructuredResultV2> => {
  switch (event.routeKey) {
    case "POST /uploads":
      return createUpload(parseBody(event));
    case "POST /incidents":
      return createIncident(parseBody(event));
    case "GET /incidents/{id}":
      return getIncident(event.pathParameters?.id);
    default:
      return json(404, { error: "Not found" });
  }
};
