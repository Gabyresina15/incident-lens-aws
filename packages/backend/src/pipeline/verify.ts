import {
  type CausalEdge,
  CausalEdgeSchema,
  type CausalNode,
  CausalNodeSchema,
  cachePk,
  DATA_TTL_SECONDS,
  incidentPk,
  type IncidentInput,
  type IncidentResult,
  IncidentResultSchema,
  type ParsedLogLine,
  type PipelineState,
  type RejectedClaim,
  resultKey,
  type RetrievedPostmortem,
  type RunbookStep,
  RunbookStepSchema,
  type StageTiming,
  type TokenUsage,
  type VerifiedCitation,
  VerifiedCitationSchema,
} from "@incidentlens/contracts";
import { z } from "zod";
import { intEnv } from "../env";
import { MAX_FIELD_CHARS, parseLogLine, parseLogs, sha256Hex, splitLines } from "../logs/parser";
import type { PipelineDeps } from "../runtime/deps";
import { getJson, getText, putJson } from "../runtime/store";
import {
  DiagnosisArtifactSchema,
  diagnosisKey,
  logsKey,
  RetrievalArtifactSchema,
  retrievalKey,
  VisionArtifactSchema,
  visionKey,
} from "./artifacts";
import { isReadOnlyCommand } from "./command-policy";
import { loadInput } from "./input";
import { extractJsonObject } from "./json";
import { showsMechanism } from "./mechanism";

export const DEFAULT_MIN_VERIFIED_CITATIONS = 2;
/** Shorter quotes match almost anything, so they prove nothing. */
export const MIN_QUOTE_CHARS = 8;
const MIN_CONFIDENCE = 0.3;
const MAX_PARSED_LOGS = 500;
const CONTEXT_LINES = 2;

// The model's draft is checked item by item with the contract schemas, minus their strictness about extra keys.
const [LogCitation, PostmortemCitation] = VerifiedCitationSchema.options;
const DraftCitationSchema = z.discriminatedUnion("sourceType", [
  z.object(LogCitation.shape),
  z.object(PostmortemCitation.shape),
]);
const DraftNodeSchema = z.object(CausalNodeSchema.shape);
const DraftEdgeSchema = z.object(CausalEdgeSchema.shape);
const DraftStepSchema = z.object({
  title: z.string().min(1),
  command: z.string(),
  citationIds: z.array(z.string()).catch([]),
});

export interface VerifyParams {
  incidentId: string;
  input: IncidentInput;
  /** The raw log bundle; line N of a citation is line N of this text. */
  rawLogs: string | undefined;
  retrieved: RetrievedPostmortem[];
  /** The model's answer, unparsed. */
  draftText: string;
  createdAt: string;
  modelId: string;
  timings: StageTiming[];
  usage: TokenUsage;
  minVerifiedCitations?: number;
  /** True when the screenshot was analysed; without logs it is the only observation of the incident. */
  screenshotAnalysed?: boolean;
  /** Shown to the user as the reading of the screenshot; never counts as evidence. */
  visionFindings?: IncidentResult["visionFindings"];
}

export interface VerifyOutcome {
  result: IncidentResult;
  /** Citations in the draft that failed verification. */
  citationsRejected: number;
  /** Citations in the draft, verified or not. */
  citationsProposed: number;
}

/** Pipes, redirections and variable expansion, which the contract's command check lets through. */
const SHELL_SYNTAX = /[|<>$\\]/;

const asArray = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const asRecord = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
const clamp = (value: unknown, fallback: number) =>
  typeof value === "number" && Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : fallback;
const describe = (value: unknown) => (JSON.stringify(value) ?? "null").slice(0, 300);

/*
 * Models drift on field types and names. These repairs only change the shape of the draft:
 * every quote still has to appear verbatim in its source.
 */
const toNumber = (value: unknown) =>
  typeof value === "string" && /^\s*\d+(\.\d+)?\s*$/.test(value) ? Number(value) : value;
const upper = (value: unknown) => (typeof value === "string" ? value.trim().toUpperCase().replace(/[ -]/g, "_") : value);
const NODE_KINDS: readonly string[] = CausalNodeSchema.shape.kind.options;

function repairCitation(item: unknown) {
  const c = asRecord(item);
  return { ...c, quote: c.quote ?? c.excerpt ?? c.text, lineNumber: toNumber(c.lineNumber) };
}
function repairNode(item: unknown) {
  const node = asRecord(item);
  const kind = upper(node.kind);
  return {
    ...node,
    kind: typeof kind === "string" && NODE_KINDS.includes(kind) ? kind : "OTHER",
    role: upper(node.role),
    confidence: toNumber(node.confidence),
  };
}
const repairEdge = (item: unknown) => ({ ...asRecord(item), confidence: toNumber(asRecord(item).confidence) });

/** Timestamps and level names: a quote made only of these matches many lines and says nothing. */
const LOG_NOISE =
  /\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:[.,]\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?|\d{1,2}:\d{2}(?::\d{2}(?:[.,]\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?|\b(?:TRACE|DEBUG|INFO|NOTICE|WARN|WARNING|ERROR|FATAL|CRITICAL)\b/g;

function isTrivialLogQuote(quote: string): boolean {
  const rest = quote.replace(LOG_NOISE, " ").replace(/\s+/g, " ").trim();
  return rest.length < MIN_QUOTE_CHARS || (rest.match(/[A-Za-z]/g)?.length ?? 0) < 3;
}

/**
 * Deterministic gate between the model and the user. Nothing reaches the result unless it is
 * backed by a quote that appears verbatim in the cited log line or retrieved postmortem; if what
 * survives cannot support a root cause, the result is an explicit INSUFFICIENT_EVIDENCE.
 */
export function verifyDraft(params: VerifyParams): VerifyOutcome {
  const { rawLogs, retrieved } = params;
  const rawLines = rawLogs === undefined ? [] : splitLines(rawLogs);
  const draft = asRecord(extractJsonObject(params.draftText));
  const graph = asRecord(draft.causalGraph);

  const rejectedClaims: RejectedClaim[] = [];
  const reject = (claim: string, reason: RejectedClaim["reason"], detail: string) => {
    rejectedClaims.push({
      id: `r-${rejectedClaims.length + 1}`,
      claim: claim.slice(0, 500) || "(empty)",
      reason,
      detail,
    });
  };

  // 1. Citations: schema, known source, verbatim quote.
  const citations: VerifiedCitation[] = [];
  const proposed = asArray(draft.citations);
  let citationsRejected = 0;
  for (const item of proposed) {
    const parsed = DraftCitationSchema.safeParse(repairCitation(item));
    const failure = ((): [RejectedClaim["reason"], string] | undefined => {
      if (!parsed.success) return ["UNKNOWN_SOURCE", "Citation is malformed or names no known source type."];
      const c = parsed.data;
      if (citations.some((existing) => existing.id === c.id)) return ["UNKNOWN_SOURCE", `Duplicate citation id ${c.id}.`];
      if (c.quote.trim().length < MIN_QUOTE_CHARS) {
        return ["QUOTE_MISMATCH", `Quote is shorter than ${MIN_QUOTE_CHARS} characters.`];
      }
      if (c.sourceType === "LOG") {
        if (isTrivialLogQuote(c.quote)) return ["NO_SUPPORTING_EVIDENCE", "Quote is only a timestamp, a level or an id."];
        const line = rawLines[c.lineNumber - 1];
        if (line === undefined || !line.trim()) return ["UNKNOWN_SOURCE", `Log line ${c.lineNumber} does not exist.`];
        // Only the part of a line that the result keeps (and the user can see) can be cited.
        if (!line.slice(0, MAX_FIELD_CHARS).includes(c.quote)) {
          return ["QUOTE_MISMATCH", `Quote is not in log line ${c.lineNumber} verbatim.`];
        }
        return undefined;
      }
      const pm = retrieved.find((p) => p.id === c.postmortemId);
      if (!pm) return ["UNKNOWN_SOURCE", `${c.postmortemId} was not retrieved.`];
      if (!pm.excerpt.includes(c.quote)) return ["QUOTE_MISMATCH", `Quote is not in ${c.postmortemId} verbatim.`];
      return undefined;
    })();
    if (failure) {
      citationsRejected += 1;
      const quote = asRecord(item).quote;
      reject(typeof quote === "string" && quote ? `Citation: "${quote}"` : `Citation: ${describe(item)}`, ...failure);
    } else if (parsed.success) {
      citations.push(parsed.data);
    }
  }
  const verifiedIds = new Set(citations.map((c) => c.id));
  const keepVerified = (ids: string[]) => [...new Set(ids)].filter((id) => verifiedIds.has(id));

  // 2. Nodes and edges keep only verified citations; a claim left with none is dropped.
  let nodes: CausalNode[] = [];
  for (const item of asArray(graph.nodes)) {
    const parsed = DraftNodeSchema.safeParse(repairNode(item));
    if (!parsed.success || nodes.some((n) => n.id === parsed.data.id)) {
      reject(`Node: ${describe(item)}`, "NO_SUPPORTING_EVIDENCE", "Node is malformed or duplicated.");
      continue;
    }
    const citationIds = keepVerified(parsed.data.citationIds);
    if (citationIds.length === 0) {
      reject(parsed.data.label, "NO_SUPPORTING_EVIDENCE", "None of the node's citations could be verified.");
      continue;
    }
    nodes.push({ ...parsed.data, citationIds });
  }

  // Exactly one root cause: the one the draft names, if it survived.
  const roots = nodes.filter((n) => n.role === "ROOT_CAUSE");
  let root = roots.find((n) => n.id === graph.rootCauseNodeId) ?? (roots.length === 1 ? roots[0] : undefined);
  nodes = nodes.map((n) => (n.role === "ROOT_CAUSE" && n !== root ? { ...n, role: "PROPAGATION" as const } : n));
  root = root && nodes.find((n) => n.id === root!.id);

  // 3. Abstention: the surviving evidence must be enough to name a root cause.
  const minCitations = params.minVerifiedCitations ?? DEFAULT_MIN_VERIFIED_CITATIONS;
  const confidence = clamp(toNumber(draft.confidence), root?.confidence ?? 0);
  const logCitationIds = new Set(citations.filter((c) => c.sourceType === "LOG").map((c) => c.id));
  const hasLogs = rawLines.some((line) => line.trim());
  const reasons: string[] = [];
  if (Object.keys(draft).length === 0) reasons.push("the model did not return a usable answer");
  else if (draft.status === "INSUFFICIENT_EVIDENCE") reasons.push("the model found no root cause in the evidence");
  else if (!hasLogs && !params.screenshotAnalysed) reasons.push("neither logs nor a readable screenshot were available");
  else if (!root) reasons.push("no root cause is backed by a verified citation");
  else {
    if (citations.length < minCitations) {
      reasons.push(`only ${citations.length} verified citation(s), ${minCitations} required`);
    }
    // A postmortem describes a past incident and a screenshot cannot be cited, so only a log line
    // shows that the cause is present now.
    if (!root.citationIds.some((id) => logCitationIds.has(id))) {
      reasons.push(
        hasLogs
          ? "the root cause is not backed by any log line"
          : "a screenshot alone cannot back a root cause; add the log lines",
      );
    }
    const rootLines = citations.flatMap((c) =>
      c.sourceType === "LOG" && root.citationIds.includes(c.id) ? [rawLines[c.lineNumber - 1] ?? ""] : [],
    );
    if (rootLines.length > 0) {
      const services = new Set(rawLines.flatMap((line, i) => parseLogLine(i + 1, line).service ?? []));
      // A postmortem can suggest what causes a symptom; only today's logs can show that it did.
      if (!rootLines.some((line) => showsMechanism(line, params.input.title, services))) {
        reasons.push("the root cause cites only symptoms (status codes, timeouts, latency), not what caused them");
      }
    }
    if (confidence < MIN_CONFIDENCE) reasons.push(`confidence ${confidence} is below ${MIN_CONFIDENCE}`);
  }
  const abstain = reasons.length > 0;
  if (abstain && root) {
    reject(root.label, "NO_SUPPORTING_EVIDENCE", `Root cause withdrawn: ${reasons.join("; ")}.`);
    nodes = nodes.filter((n) => n.id !== root!.id);
  }

  const nodeIds = new Set(nodes.map((n) => n.id));
  const edges: CausalEdge[] = [];
  for (const item of asArray(graph.edges)) {
    const parsed = DraftEdgeSchema.safeParse(repairEdge(item));
    if (!parsed.success || edges.some((e) => e.id === parsed.data.id)) {
      reject(`Edge: ${describe(item)}`, "NO_SUPPORTING_EVIDENCE", "Edge is malformed or duplicated.");
      continue;
    }
    const edge = parsed.data;
    const citationIds = keepVerified(edge.citationIds);
    const name = `${edge.source} -> ${edge.target}${edge.label ? ` (${edge.label})` : ""}`;
    if (!nodeIds.has(edge.source) || !nodeIds.has(edge.target)) {
      reject(name, "NO_SUPPORTING_EVIDENCE", "Edge connects a node that was not verified.");
    } else if (citationIds.length === 0) {
      reject(name, "NO_SUPPORTING_EVIDENCE", "None of the edge's citations could be verified.");
    } else {
      edges.push({ ...edge, citationIds });
    }
  }

  // 4. Runbook: only single, read-only AWS CLI commands backed by verified citations.
  const steps: RunbookStep[] = [];
  const draftRunbook = asRecord(draft.runbook);
  for (const item of abstain ? [] : asArray(draftRunbook.steps)) {
    const parsed = DraftStepSchema.safeParse(item);
    if (!parsed.success) {
      reject(`Runbook step: ${describe(item)}`, "UNSAFE_COMMAND", "Runbook step is malformed.");
      continue;
    }
    const citationIds = keepVerified(parsed.data.citationIds);
    if (citationIds.length === 0) {
      reject(parsed.data.title, "NO_SUPPORTING_EVIDENCE", "None of the step's citations could be verified.");
      continue;
    }
    // readOnly is what the allow list says, never what the model claims.
    const step = RunbookStepSchema.safeParse({ ...parsed.data, order: steps.length + 1, readOnly: true, verified: true, citationIds });
    const claim = `${parsed.data.title}: ${parsed.data.command}`;
    if (!step.success || SHELL_SYNTAX.test(step.data.command)) {
      reject(claim, "UNSAFE_COMMAND", "Not a single plain AWS CLI command.");
    } else if (!isReadOnlyCommand(step.data.command)) {
      reject(claim, "UNSAFE_COMMAND", "Not on the list of read-only AWS operations.");
    } else {
      steps.push(step.data);
    }
  }

  // 5. parsedLogs: the cited lines with a little context, original line numbers intact.
  const cited = new Set(citations.flatMap((c) => (c.sourceType === "LOG" ? [c.lineNumber] : [])));
  let parsedLogs: ParsedLogLine[] = [];
  if (rawLogs !== undefined && cited.size > 0) {
    const wanted = new Set<number>();
    for (const n of cited) for (let d = -CONTEXT_LINES; d <= CONTEXT_LINES; d++) wanted.add(n + d);
    const context = parseLogs(rawLogs).lines.filter((line) => wanted.has(line.lineNumber));
    const budget = Math.max(0, MAX_PARSED_LOGS - cited.size);
    let extra = 0;
    parsedLogs = context.filter((line) => cited.has(line.lineNumber) || extra++ < budget).slice(0, MAX_PARSED_LOGS);
  }
  // A quote beyond the 4,000 characters kept per line cannot be shown, so it cannot be cited.
  const shown = new Map(parsedLogs.map((line) => [line.lineNumber, line.raw]));
  const displayable = citations.filter((c) => c.sourceType !== "LOG" || shown.get(c.lineNumber)?.includes(c.quote));

  const diagnosed = !abstain && root !== undefined;
  const summary = typeof draft.summary === "string" && draft.summary.trim() ? draft.summary.trim() : undefined;
  const base = {
    schemaVersion: "2.0" as const,
    incidentId: params.incidentId,
    createdAt: params.createdAt,
    title: params.input.title,
    retrievedPostmortems: retrieved,
    timings: params.timings,
    usage: params.usage,
    modelId: params.modelId,
    ...(params.visionFindings ? { visionFindings: params.visionFindings } : {}),
  };
  const candidate: IncidentResult = {
    ...base,
    status: diagnosed ? "DIAGNOSED" : "INSUFFICIENT_EVIDENCE",
    summary: diagnosed
      ? (summary ?? root!.label)
      : `Insufficient evidence to name a root cause: ${reasons.join("; ") || "no verified root cause"}.`,
    confidence: diagnosed ? confidence : 0,
    causalGraph: { nodes, edges, rootCauseNodeId: diagnosed ? root!.id : null },
    parsedLogs,
    citations: displayable,
    runbook: diagnosed && steps.length > 0 ? { title: String(draftRunbook.title || "Remediation runbook"), steps } : null,
    rejectedClaims,
  };

  const checked = IncidentResultSchema.safeParse(candidate);
  if (checked.success) return { result: checked.data, citationsRejected, citationsProposed: proposed.length };

  // The contract is the last line of defence: anything it refuses becomes a bare abstention.
  return {
    result: IncidentResultSchema.parse({
      ...base,
      status: "INSUFFICIENT_EVIDENCE",
      summary: "Insufficient evidence: the verified result did not satisfy the result contract.",
      confidence: 0,
      causalGraph: { nodes: [], edges: [], rootCauseNodeId: null },
      parsedLogs: [],
      citations: [],
      runbook: null,
      rejectedClaims,
    } satisfies IncidentResult),
    citationsRejected,
    citationsProposed: proposed.length,
  };
}

async function persist(deps: PipelineDeps, state: PipelineState, result: IncidentResult): Promise<void> {
  await putJson(deps.store, resultKey(state.incidentId), result);
  await deps.table.update(incidentPk(state.incidentId), { state: "COMPLETED" });
  // Only real diagnoses are worth reusing from the cache.
  if (result.status === "DIAGNOSED") {
    await deps.table.put({
      pk: cachePk(state.cacheKey),
      incidentId: state.incidentId,
      expiresAt: Math.floor(deps.now() / 1000) + DATA_TTL_SECONDS,
    });
  }
}

export async function runVerify(deps: PipelineDeps, state: PipelineState): Promise<VerifyOutcome> {
  const started = deps.now();
  const input = await loadInput(deps.store, state);
  const rawLogs = await getText(deps.store, logsKey(state));
  const vision = VisionArtifactSchema.safeParse(await getJson(deps.store, visionKey(state))).data;
  const retrieval = RetrievalArtifactSchema.parse(await getJson(deps.store, retrievalKey(state)));
  const diagnosis = DiagnosisArtifactSchema.parse(await getJson(deps.store, diagnosisKey(state)));

  // Line numbers only mean something against the exact bytes that were parsed.
  if (rawLogs !== undefined && retrieval.logSha256 !== sha256Hex(rawLogs)) {
    throw new Error("Log bundle changed between retrieval and verification");
  }

  const outcome = verifyDraft({
    incidentId: state.incidentId,
    input,
    rawLogs,
    retrieved: retrieval.retrieved,
    draftText: diagnosis.text,
    createdAt: new Date(deps.now()).toISOString(),
    modelId: deps.config.modelId,
    timings: [
      { stage: "VISION", durationMs: vision?.durationMs ?? 0 },
      { stage: "RAG", durationMs: retrieval.durationMs },
      { stage: "CONVERSE", durationMs: diagnosis.durationMs },
    ],
    usage: {
      inputTokens: (vision?.usage.inputTokens ?? 0) + diagnosis.usage.inputTokens,
      outputTokens: (vision?.usage.outputTokens ?? 0) + diagnosis.usage.outputTokens,
    },
    screenshotAnalysed: vision?.mode === "VISION",
    visionFindings: vision?.mode === "VISION" ? vision.findings : undefined,
    minVerifiedCitations: intEnv("MIN_VERIFIED_CITATIONS", DEFAULT_MIN_VERIFIED_CITATIONS),
  });
  outcome.result.timings.push({ stage: "VERIFY", durationMs: Math.max(0, Math.round(deps.now() - started)) });
  await persist(deps, state, outcome.result);
  return outcome;
}
