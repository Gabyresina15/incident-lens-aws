import { type PipelineState, RetrievedPostmortemSchema, RUNS_PREFIX, TokenUsageSchema } from "@incidentlens/contracts";
import { z } from "zod";

/** Stage outputs live in S3 under runs/<incidentId>/ so the Step Functions state stays tiny. */
const runKey = (state: Pick<PipelineState, "incidentId">, name: string) => `${RUNS_PREFIX}${state.incidentId}/${name}`;
export const logsKey = (state: Pick<PipelineState, "incidentId">) => runKey(state, "logs.txt");
export const visionKey = (state: Pick<PipelineState, "incidentId">) => runKey(state, "vision.json");
export const retrievalKey = (state: Pick<PipelineState, "incidentId">) => runKey(state, "retrieval.json");
export const diagnosisKey = (state: Pick<PipelineState, "incidentId">) => runKey(state, "diagnosis.json");

const Duration = z.number().int().nonnegative();

export const VisionFindingsSchema = z.object({
  summary: z.string().max(2_000).catch(""),
  metrics: z
    .array(z.object({ name: z.string(), value: z.union([z.number(), z.string()]), unit: z.string().optional() }))
    .max(50)
    .catch([]),
  anomalies: z.array(z.string().max(500)).max(50).catch([]),
});

export const VisionArtifactSchema = z.object({
  /** LOG_ONLY: no screenshot, or it could not be analysed. */
  mode: z.enum(["VISION", "LOG_ONLY"]),
  reason: z.string().optional(),
  findings: VisionFindingsSchema.optional(),
  hasLogs: z.boolean(),
  usage: TokenUsageSchema,
  durationMs: Duration,
});

export const EvidenceLineSchema = z.object({
  lineNumber: z.number().int().positive(),
  level: z.string(),
  service: z.string().optional(),
  raw: z.string(),
  message: z.string(),
  occurrences: z.number().int().positive(),
});

export const RetrievalArtifactSchema = z.object({
  /** SHA-256 of the raw log bundle the line numbers refer to; null without logs. */
  logSha256: z.string().nullable(),
  totalLines: z.number().int().nonnegative(),
  distinctLines: z.number().int().nonnegative(),
  evidence: z.array(EvidenceLineSchema),
  retrieval: z.enum(["HYBRID", "LEXICAL_ONLY", "NONE"]),
  retrieved: z.array(RetrievedPostmortemSchema),
  durationMs: Duration,
});

export const DiagnosisArtifactSchema = z.object({
  text: z.string(),
  stopReason: z.string(),
  usage: TokenUsageSchema,
  durationMs: Duration,
});

export type VisionFindings = z.infer<typeof VisionFindingsSchema>;
export type VisionArtifact = z.infer<typeof VisionArtifactSchema>;
export type RetrievalArtifact = z.infer<typeof RetrievalArtifactSchema>;
export type DiagnosisArtifact = z.infer<typeof DiagnosisArtifactSchema>;
