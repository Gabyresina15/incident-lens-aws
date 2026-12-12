import { createHash, randomUUID } from "node:crypto";
import {
  cachePk,
  DATA_TTL_SECONDS,
  incidentPk,
  type IncidentInput,
  IncidentIdSchema,
  IncidentInputSchema,
  IncidentResultSchema,
  MAX_UPLOAD_BYTES,
  type PipelineState,
  resultKey,
  RUNS_PREFIX,
  UPLOAD_URL_TTL_SECONDS,
  UploadRequestSchema,
  UPLOADS_PREFIX,
} from "@incidentlens/contracts";
import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2 } from "aws-lambda";
import { logEvent } from "../observability/emf";
import { traced } from "../observability/xray";
import { COMMAND_POLICY_VERSION } from "../pipeline/command-policy";
import { reserveLiveCalls } from "../pipeline/daily-cap";
import { type ApiDeps, getDeps } from "../runtime/deps";
import { getJson, putJson } from "../runtime/store";

/** After this long a PROCESSING record means the execution died without reporting. */
const STALE_AFTER_MS = 6 * 60 * 1000;

const json = (
  statusCode: number,
  body: unknown,
  headers: Record<string, string> = {},
): APIGatewayProxyStructuredResultV2 => ({
  statusCode,
  headers: { "content-type": "application/json", ...headers },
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

/** TTL deletion is lazy, so expired items are ignored here too. */
async function getItem(deps: ApiDeps, pk: string) {
  const item = await deps.table.get(pk);
  return item && Number(item.expiresAt) > Math.floor(deps.now() / 1000) ? item : undefined;
}

async function createUpload(deps: ApiDeps, body: unknown) {
  const request = UploadRequestSchema.safeParse(body);
  if (!request.success) return json(400, { error: "Invalid upload request" });
  const key = `${UPLOADS_PREFIX}${randomUUID()}/${request.data.fileName}`;
  const { url, fields } = await deps.presignUpload(key, request.data.contentType);
  return json(201, { key, url, fields, maxBytes: MAX_UPLOAD_BYTES, expiresInSeconds: UPLOAD_URL_TTL_SECONDS });
}

/**
 * SHA-256 over the evidence, the uploaded bytes, the models and the command policy, so changing either misses the cache.
 * `occurredAt` is left out: clients stamp it per submission and it would make every key unique.
 */
async function computeCacheKey(deps: ApiDeps, input: IncidentInput): Promise<string | undefined> {
  const hash = createHash("sha256");
  const { modelId, embedModelId } = deps.config;
  const { logsKey, screenshotKey, title, service, description, logs } = input;
  hash.update(JSON.stringify([COMMAND_POLICY_VERSION, modelId, embedModelId, title, service, description, logs]));
  for (const key of [logsKey, screenshotKey]) {
    if (!key) {
      hash.update("-");
      continue;
    }
    const bytes = await deps.store.get(key);
    if (!bytes) return undefined;
    hash.update(createHash("sha256").update(bytes).digest());
  }
  return hash.digest("hex");
}

/** Bedrock calls one run makes: query embedding, diagnosis and, with a screenshot, vision. */
const liveCallsFor = (input: IncidentInput): number => (input.screenshotKey ? 3 : 2);

async function createIncident(deps: ApiDeps, body: unknown) {
  const input = IncidentInputSchema.safeParse(body);
  if (!input.success) return json(400, { error: "Invalid incident input" });

  const cacheKey = await computeCacheKey(deps, input.data);
  if (!cacheKey) return json(400, { error: "Referenced upload not found" });

  // Cached answers cost nothing, so they are served even after the daily cap is reached.
  const cached = await getItem(deps, cachePk(cacheKey));
  // The cache entry is written after the incident, so it can outlive it by the length of a run.
  if (cached && (await getItem(deps, incidentPk(String(cached.incidentId))))) {
    return json(200, { incidentId: cached.incidentId, state: "COMPLETED", cacheHit: true });
  }

  if (!(await reserveLiveCalls(deps.table, liveCallsFor(input.data), deps.now()))) {
    logEvent("WARN", "daily live Bedrock call cap reached", {}, deps.log);
    return json(429, { error: "Daily analysis limit reached. Try again tomorrow." }, { "retry-after": "3600" });
  }

  const incidentId = `inc_${randomUUID()}`;
  const inputKey = `${RUNS_PREFIX}${incidentId}/input.json`;
  await putJson(deps.store, inputKey, input.data);
  await deps.table.put({
    pk: incidentPk(incidentId),
    state: "PROCESSING",
    createdAt: deps.now(),
    expiresAt: Math.floor(deps.now() / 1000) + DATA_TTL_SECONDS,
  });
  const state: PipelineState = { incidentId, inputKey, cacheKey };
  await deps.startExecution(state);
  return json(202, { incidentId, state: "PROCESSING", cacheHit: false });
}

async function getIncident(deps: ApiDeps, id: string | undefined) {
  const incidentId = IncidentIdSchema.safeParse(id);
  if (!incidentId.success) return json(404, { error: "Not found" });
  const item = await getItem(deps, incidentPk(incidentId.data));
  if (!item) return json(404, { error: "Not found" });

  const base = { incidentId: incidentId.data };
  if (item.state === "COMPLETED") {
    const stored = await getJson(deps.store, resultKey(incidentId.data));
    if (stored === undefined) return json(404, { error: "Result expired" });
    return json(200, { ...base, state: "COMPLETED", result: IncidentResultSchema.parse(stored) });
  }
  if (item.state === "FAILED" || deps.now() - Number(item.createdAt) > STALE_AFTER_MS) {
    return json(200, { ...base, state: "FAILED", error: "Analysis failed" });
  }
  return json(200, { ...base, state: "PROCESSING" });
}

export const createApiHandler =
  (deps: () => ApiDeps) =>
  (event: APIGatewayProxyEventV2): Promise<APIGatewayProxyStructuredResultV2> =>
    traced(`Api ${event.routeKey}`, async () => {
      switch (event.routeKey) {
        case "POST /uploads":
          return createUpload(deps(), parseBody(event));
        case "POST /incidents":
          return createIncident(deps(), parseBody(event));
        case "GET /incidents/{id}":
          return getIncident(deps(), event.pathParameters?.id);
        default:
          return json(404, { error: "Not found" });
      }
    });

export const handler = createApiHandler(getDeps);
