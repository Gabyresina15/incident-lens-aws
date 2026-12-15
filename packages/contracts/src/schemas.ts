import { z } from "zod";
import { UPLOADS_PREFIX } from "./constants";

const Id = z.string().min(1).max(128);
const Ratio = z.number().min(0).max(1);
const Count = z.number().int().nonnegative();
const IsoDate = z.iso.datetime();

export const IncidentIdSchema = z.string().regex(/^inc_[A-Za-z0-9-]{8,64}$/);

/** Key issued by `POST /uploads`: uploads/<uuid>/<file name>. */
export const UploadKeySchema = z
  .string()
  .regex(new RegExp(`^${UPLOADS_PREFIX}[0-9a-f-]{36}/[A-Za-z0-9._-]{1,100}$`));

export const IncidentInputSchema = z
  .strictObject({
    title: z.string().min(1).max(200),
    service: z.string().min(1).max(100).optional(),
    description: z.string().max(4_000).optional(),
    occurredAt: IsoDate.optional(),
    /** Inline log text. Larger logs go through `logsKey`. */
    logs: z.string().min(1).max(100_000).optional(),
    logsKey: UploadKeySchema.optional(),
    screenshotKey: UploadKeySchema.optional(),
  })
  .refine((v) => v.logs ?? v.logsKey ?? v.screenshotKey, {
    message: "Provide at least one of logs, logsKey or screenshotKey",
  });

export const ParsedLogLineSchema = z.strictObject({
  /** 1-based line number in the ORIGINAL log, even when only a subset of lines is kept. */
  lineNumber: z.number().int().positive(),
  raw: z.string().max(4_000),
  timestamp: IsoDate.optional(),
  level: z.enum(["DEBUG", "INFO", "WARN", "ERROR", "FATAL", "UNKNOWN"]),
  service: z.string().max(100).optional(),
  message: z.string().max(4_000),
});

export const RetrievedPostmortemSchema = z.strictObject({
  id: z.string().regex(/^PM-\d+$/),
  title: z.string().min(1),
  excerpt: z.string().min(1).max(4_000),
  /** Reciprocal Rank Fusion score NORMALIZED to 0..1 (1 = ranked first by every retriever). See rrf.ts. */
  rrfScore: Ratio,
  denseRank: z.number().int().positive().optional(),
  lexicalRank: z.number().int().positive().optional(),
});

export const CausalNodeSchema = z.strictObject({
  id: Id,
  label: z.string().min(1),
  service: z.string().min(1),
  kind: z.enum(["API_GATEWAY", "LAMBDA", "DATABASE", "QUEUE", "EXTERNAL", "OTHER"]),
  role: z.enum(["ROOT_CAUSE", "PROPAGATION", "SYMPTOM"]),
  confidence: Ratio,
  summary: z.string().max(1_000).optional(),
  citationIds: z.array(Id),
});

/** Edges point in the CAUSAL direction: `source` causes the failure observed in `target`. */
export const CausalEdgeSchema = z.strictObject({
  id: Id,
  source: Id,
  target: Id,
  label: z.string().max(200).optional(),
  confidence: Ratio,
  citationIds: z.array(Id),
});

const duplicates = (ids: string[]) => ids.filter((id, i) => ids.indexOf(id) !== i);

export const CausalGraphSchema = z
  .strictObject({
    nodes: z.array(CausalNodeSchema),
    edges: z.array(CausalEdgeSchema),
    rootCauseNodeId: Id.nullable(),
  })
  .superRefine((graph, ctx) => {
    const fail = (message: string) => ctx.addIssue({ code: "custom", message });
    const nodeIds = graph.nodes.map((n) => n.id);
    for (const id of duplicates(nodeIds)) fail(`duplicate node id ${id}`);
    for (const id of duplicates(graph.edges.map((e) => e.id))) fail(`duplicate edge id ${id}`);
    for (const e of graph.edges) {
      for (const end of [e.source, e.target]) {
        if (!nodeIds.includes(end)) fail(`edge ${e.id} references unknown node ${end}`);
      }
    }
    const roots = graph.nodes.filter((n) => n.role === "ROOT_CAUSE").map((n) => n.id);
    if (graph.rootCauseNodeId === null) {
      if (roots.length > 0) fail("rootCauseNodeId is null but a node has role ROOT_CAUSE");
    } else if (roots.length !== 1 || roots[0] !== graph.rootCauseNodeId) {
      fail("rootCauseNodeId must be the only node with role ROOT_CAUSE");
    }
  });

export const VerifiedCitationSchema = z.discriminatedUnion("sourceType", [
  z.strictObject({
    id: Id,
    sourceType: z.literal("LOG"),
    lineNumber: z.number().int().positive(),
    /** Exact substring of that log line. */
    quote: z.string().min(1),
  }),
  z.strictObject({
    id: Id,
    sourceType: z.literal("POSTMORTEM"),
    postmortemId: z.string().regex(/^PM-\d+$/),
    /** Exact substring of the retrieved excerpt. */
    quote: z.string().min(1),
  }),
]);

export const RejectedClaimSchema = z.strictObject({
  id: Id,
  claim: z.string().min(1),
  reason: z.enum([
    "NO_SUPPORTING_EVIDENCE",
    "QUOTE_MISMATCH",
    "UNKNOWN_SOURCE",
    "UNSAFE_COMMAND",
  ]),
  detail: z.string().min(1),
});

export const RunbookStepSchema = z.strictObject({
  order: z.number().int().positive(),
  title: z.string().min(1),
  /** A single AWS CLI command. No chaining or command substitution. */
  command: z
    .string()
    .regex(/^aws [a-z0-9-]+ [a-z0-9-]+/)
    .refine((c) => !/[;&`\n\r]|\$\(/.test(c), "command chaining/substitution is not allowed"),
  readOnly: z.boolean(),
  /** Unverified steps are never listed here; they are reported as RejectedClaim. */
  verified: z.literal(true),
  citationIds: z.array(Id).min(1),
});

export const RunbookSchema = z.strictObject({
  title: z.string().min(1),
  steps: z.array(RunbookStepSchema).min(1),
});

export const StageNameSchema = z.enum(["VISION", "RAG", "CONVERSE", "VERIFY"]);

export const StageTimingSchema = z.strictObject({
  stage: StageNameSchema,
  durationMs: Count,
});

export const TokenUsageSchema = z.strictObject({ inputTokens: Count, outputTokens: Count });

export const IncidentStatusSchema = z.enum(["DIAGNOSED", "INSUFFICIENT_EVIDENCE"]);

/** What the Vision stage read in the screenshot. A model's reading: nothing here is a verified citation. */
export const VisionFindingsSchema = z.strictObject({
  summary: z.string().max(2_000),
  metrics: z
    .array(z.strictObject({ name: z.string(), value: z.union([z.number(), z.string()]), unit: z.string().optional() }))
    .max(50),
  anomalies: z.array(z.string().max(500)).max(50),
});

export const IncidentResultSchema = z
  .strictObject({
    schemaVersion: z.literal("2.0"),
    incidentId: IncidentIdSchema,
    status: IncidentStatusSchema,
    createdAt: IsoDate,
    title: z.string().min(1),
    summary: z.string().min(1),
    confidence: Ratio,
    causalGraph: CausalGraphSchema,
    /** Cited lines plus context, not the whole upload. */
    parsedLogs: z.array(ParsedLogLineSchema).max(500),
    retrievedPostmortems: z.array(RetrievedPostmortemSchema),
    citations: z.array(VerifiedCitationSchema),
    runbook: RunbookSchema.nullable(),
    rejectedClaims: z.array(RejectedClaimSchema),
    timings: z.array(StageTimingSchema),
    usage: TokenUsageSchema,
    modelId: z.string().min(1),
    /** Present only when a screenshot was read. */
    visionFindings: VisionFindingsSchema.optional(),
  })
  .superRefine((result, ctx) => {
    const fail = (message: string) => ctx.addIssue({ code: "custom", message });
    const citationIds = result.citations.map((c) => c.id);
    for (const id of duplicates(citationIds)) fail(`duplicate citation id ${id}`);

    for (const c of result.citations) {
      if (c.sourceType === "LOG") {
        const line = result.parsedLogs.find((l) => l.lineNumber === c.lineNumber);
        if (!line?.raw.includes(c.quote)) fail(`citation ${c.id} does not match log line ${c.lineNumber}`);
      } else {
        const pm = result.retrievedPostmortems.find((p) => p.id === c.postmortemId);
        if (!pm?.excerpt.includes(c.quote)) fail(`citation ${c.id} does not match ${c.postmortemId}`);
      }
    }

    const referenced = [
      ...result.causalGraph.nodes.flatMap((n) => n.citationIds),
      ...result.causalGraph.edges.flatMap((e) => e.citationIds),
      ...(result.runbook?.steps.flatMap((s) => s.citationIds) ?? []),
    ];
    for (const id of referenced) {
      if (!citationIds.includes(id)) fail(`unknown citation id ${id}`);
    }

    const rootId = result.causalGraph.rootCauseNodeId;
    if (result.status === "DIAGNOSED") {
      const root = result.causalGraph.nodes.find((n) => n.id === rootId);
      if (!root || root.citationIds.length === 0) fail("DIAGNOSED requires a cited root cause");
    } else if (rootId !== null || result.runbook !== null) {
      fail("INSUFFICIENT_EVIDENCE cannot name a root cause or a runbook");
    }
  });

export const EvalMetricsSchema = z.strictObject({
  runId: Id,
  createdAt: IsoDate,
  modelId: z.string().min(1),
  cases: Count,
  rootCauseAccuracy: Ratio,
  citationPrecision: Ratio,
  hallucinationRate: Ratio,
  insufficientEvidenceAccuracy: Ratio,
  retrievalRecallAt3: Ratio,
  latencyP50Ms: Count,
  latencyP95Ms: Count,
  usage: TokenUsageSchema,
});

export type IncidentInput = z.infer<typeof IncidentInputSchema>;
export type ParsedLogLine = z.infer<typeof ParsedLogLineSchema>;
export type RetrievedPostmortem = z.infer<typeof RetrievedPostmortemSchema>;
export type CausalNode = z.infer<typeof CausalNodeSchema>;
export type CausalEdge = z.infer<typeof CausalEdgeSchema>;
export type CausalGraph = z.infer<typeof CausalGraphSchema>;
export type VerifiedCitation = z.infer<typeof VerifiedCitationSchema>;
export type RejectedClaim = z.infer<typeof RejectedClaimSchema>;
export type RunbookStep = z.infer<typeof RunbookStepSchema>;
export type Runbook = z.infer<typeof RunbookSchema>;
export type StageName = z.infer<typeof StageNameSchema>;
export type StageTiming = z.infer<typeof StageTimingSchema>;
export type TokenUsage = z.infer<typeof TokenUsageSchema>;
export type IncidentStatus = z.infer<typeof IncidentStatusSchema>;
export type IncidentResult = z.infer<typeof IncidentResultSchema>;
export type EvalMetrics = z.infer<typeof EvalMetricsSchema>;
