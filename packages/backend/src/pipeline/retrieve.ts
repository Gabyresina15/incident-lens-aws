import { type PipelineState, RUNBOOKS_INDEX_KEY, type RetrievedPostmortem } from "@incidentlens/contracts";
import { type EvidenceLine, parseLogs, selectEvidence } from "../logs/parser";
import { logEvent } from "../observability/emf";
import { hybridSearch } from "../rag/hybrid";
import { loadIndex } from "../rag/index-loader";
import type { PipelineDeps } from "../runtime/deps";
import { getJson, getText, putJson } from "../runtime/store";
import { logsKey, type RetrievalArtifact, retrievalKey, VisionArtifactSchema, visionKey } from "./artifacts";
import { loadInput } from "./input";

const MAX_QUERY_CHARS = 4_000;
/** Lines without a level are searched too, but bounded so they cannot crowd out the rest of the query. */
const MAX_UNLEVELLED_LINES = 20;
const MAX_UNLEVELLED_CHARS = 200;

export async function runRetrieve(deps: PipelineDeps, state: PipelineState): Promise<RetrievalArtifact> {
  const started = deps.now();
  const input = await loadInput(deps.store, state);
  const rawLogs = await getText(deps.store, logsKey(state));
  const vision = VisionArtifactSchema.safeParse(await getJson(deps.store, visionKey(state))).data;

  const bundle = rawLogs === undefined ? undefined : parseLogs(rawLogs);
  const evidence: EvidenceLine[] = bundle ? selectEvidence(bundle) : [];

  const severe = evidence.filter((line) => ["WARN", "ERROR", "FATAL"].includes(line.level));
  const unlevelled = evidence.filter((line) => line.level === "UNKNOWN").slice(0, MAX_UNLEVELLED_LINES);
  const query = [
    input.title,
    input.service,
    input.description,
    vision?.findings?.summary,
    ...(vision?.findings?.anomalies ?? []),
    ...severe.map((line) => line.message),
    ...unlevelled.map((line) => line.message.slice(0, MAX_UNLEVELLED_CHARS)),
  ]
    .filter(Boolean)
    .join("\n")
    .slice(0, MAX_QUERY_CHARS);

  const { incidentId } = state;
  let retrieval: RetrievalArtifact["retrieval"] = "NONE";
  let retrieved: RetrievedPostmortem[] = [];
  const index = await loadIndex(deps.store, process.env.RUNBOOKS_INDEX_KEY || RUNBOOKS_INDEX_KEY);
  if (!index) {
    logEvent("WARN", "runbooks index not found; continuing without postmortems", { incidentId }, deps.log);
  } else {
    let vector: number[] | null = null;
    if (index.index.embedModelId !== deps.config.embedModelId) {
      logEvent("WARN", "index was built with another embedding model; using lexical search only", {
        incidentId,
        index: index.index.embedModelId,
        configured: deps.config.embedModelId,
      }, deps.log);
    } else {
      try {
        vector = await deps.bedrock.embed(query);
      } catch (error) {
        logEvent("WARN", "query embedding failed; using lexical search only", { incidentId, error: String(error) }, deps.log);
      }
    }
    retrieval = vector ? "HYBRID" : "LEXICAL_ONLY";
    retrieved = hybridSearch(index, query, vector);
  }
  logEvent("INFO", "retrieval finished", { incidentId, retrieval, hits: retrieved.map((hit) => hit.id) }, deps.log);

  const artifact: RetrievalArtifact = {
    logSha256: bundle?.sha256 ?? null,
    totalLines: bundle?.totalLines ?? 0,
    distinctLines: bundle?.deduped.length ?? 0,
    evidence,
    retrieval,
    retrieved,
    durationMs: Math.max(0, Math.round(deps.now() - started)),
  };
  await putJson(deps.store, retrievalKey(state), artifact);
  return artifact;
}
