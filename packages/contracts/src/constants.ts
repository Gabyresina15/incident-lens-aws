/** Shared limits and names. Infra and backend import these so they cannot drift apart. */
export const MAX_UPLOAD_BYTES = 2 * 1024 * 1024;
export const UPLOAD_URL_TTL_SECONDS = 300;
export const DATA_TTL_DAYS = 7;
export const DATA_TTL_SECONDS = DATA_TTL_DAYS * 24 * 60 * 60;

/** Artifacts bucket layout. Only `uploads/` and `runs/` expire; the index is permanent. */
export const UPLOADS_PREFIX = "uploads/";
export const RUNS_PREFIX = "runs/";
export const RUNBOOKS_INDEX_KEY = "runbooks-index.json";

export const resultKey = (incidentId: string): string => `${RUNS_PREFIX}${incidentId}/result.json`;

/** DynamoDB single-table layout: partition key `pk`, TTL attribute `expiresAt` (epoch seconds). */
export const TABLE_PARTITION_KEY = "pk";
export const TABLE_TTL_ATTRIBUTE = "expiresAt";
export const incidentPk = (incidentId: string): string => `INCIDENT#${incidentId}`;
export const cachePk = (sha256Hex: string): string => `CACHE#${sha256Hex}`;
