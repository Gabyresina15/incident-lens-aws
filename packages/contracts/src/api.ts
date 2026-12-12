/** HTTP API and Step Functions payload contracts. */
import { z } from "zod";
import { MAX_UPLOAD_BYTES } from "./constants";
import { IncidentIdSchema, IncidentResultSchema } from "./schemas";

export const UploadContentTypeSchema = z.enum(["image/png", "image/jpeg", "image/webp", "text/plain"]);

/** POST /uploads */
export const UploadRequestSchema = z.strictObject({
  fileName: z.string().regex(/^[A-Za-z0-9._-]{1,100}$/),
  contentType: UploadContentTypeSchema,
});

/** Upload with a multipart/form-data POST to `url`: all `fields` first, then `file`. */
export const UploadResponseSchema = z.strictObject({
  key: z.string(),
  url: z.string(),
  fields: z.record(z.string(), z.string()),
  maxBytes: z.literal(MAX_UPLOAD_BYTES),
  expiresInSeconds: z.number().int().positive(),
});

export const IncidentStateSchema = z.enum(["PROCESSING", "COMPLETED", "FAILED"]);

/** POST /incidents (request body is IncidentInput). */
export const CreateIncidentResponseSchema = z.strictObject({
  incidentId: IncidentIdSchema,
  state: IncidentStateSchema,
  cacheHit: z.boolean(),
});

/** GET /incidents/{id} */
export const GetIncidentResponseSchema = z.discriminatedUnion("state", [
  z.strictObject({ incidentId: IncidentIdSchema, state: z.literal("PROCESSING") }),
  z.strictObject({ incidentId: IncidentIdSchema, state: z.literal("COMPLETED"), result: IncidentResultSchema }),
  z.strictObject({ incidentId: IncidentIdSchema, state: z.literal("FAILED"), error: z.string() }),
]);

/** Passed between Step Functions stages. Keep it small (256 KB limit): put payloads in S3. */
export const PipelineStateSchema = z.object({
  incidentId: IncidentIdSchema,
  inputKey: z.string(),
  cacheKey: z.string().regex(/^[0-9a-f]{64}$/),
});

export type UploadRequest = z.infer<typeof UploadRequestSchema>;
export type UploadResponse = z.infer<typeof UploadResponseSchema>;
export type IncidentState = z.infer<typeof IncidentStateSchema>;
export type CreateIncidentResponse = z.infer<typeof CreateIncidentResponseSchema>;
export type GetIncidentResponse = z.infer<typeof GetIncidentResponseSchema>;
export type PipelineState = z.infer<typeof PipelineStateSchema>;
