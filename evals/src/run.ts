import {
  AwsBedrockPort,
  buildIndex,
  HeuristicMockBedrockPort,
  logsKey,
  MemoryObjectStore,
  MemoryTable,
  type PipelineDeps,
  putJson,
  readCorpus,
  RetrievalArtifactSchema,
  retrievalKey,
  getJson,
  getText,
  runPipeline,
  SAMPLE_CORPUS_DIR,
  sha256Hex,
} from "@incidentlens/backend";
import { type IncidentInput, RUNBOOKS_INDEX_KEY, UPLOADS_PREFIX, RUNS_PREFIX } from "@incidentlens/contracts";
import type { GoldenCase } from "./golden";
import type { CaseOutcome } from "./metrics";

export type EvalMode = "mock" | "live";

/** A tiny valid PNG header followed by filler; the mock only looks at the bytes, live models get a blank image. */
const SCREENSHOT = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52, 0x00, 0x00, 0x00,
  0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4, 0x89, 0x00, 0x00, 0x00, 0x0d, 0x49,
  0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00, 0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00, 0x00,
  0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
]);

export interface EvalRunOptions {
  mode: EvalMode;
  corpusDir?: string;
}

/**
 * Runs every golden case through the real pipeline stages with in-memory storage. In mock mode
 * nothing leaves the process; in live mode only Bedrock is real.
 */
export async function runEval(cases: GoldenCase[], options: EvalRunOptions): Promise<CaseOutcome[]> {
  const bedrock = options.mode === "mock" ? new HeuristicMockBedrockPort() : new AwsBedrockPort();
  const store = new MemoryObjectStore();
  let clock = Date.UTC(2026, 10, 3, 12, 0, 0);
  const deps: PipelineDeps = {
    store,
    table: new MemoryTable(),
    bedrock,
    config: bedrock.config,
    // A fixed clock keeps the mock report byte-for-byte reproducible.
    now: options.mode === "mock" ? () => (clock += 5) : Date.now,
    log: () => {},
  };

  const corpus = readCorpus(options.corpusDir ?? SAMPLE_CORPUS_DIR);
  await putJson(store, RUNBOOKS_INDEX_KEY, await buildIndex(corpus, bedrock, bedrock.config.embedModelId));

  const outcomes: CaseOutcome[] = [];
  for (const golden of cases) {
    const incidentId = `inc_eval-${golden.id}`;
    const input: IncidentInput = { ...golden.input };
    if (golden.screenshot) {
      input.screenshotKey = `${UPLOADS_PREFIX}00000000-0000-4000-8000-000000000000/${golden.id}.png`;
      await store.put(input.screenshotKey, SCREENSHOT);
    }
    const state = { incidentId, inputKey: `${RUNS_PREFIX}${incidentId}/input.json`, cacheKey: sha256Hex(golden.id) };
    await putJson(store, state.inputKey, input);

    let rejected = 0;
    let proposed = 0;
    const result = await runPipeline(deps, state, (outcome) => {
      rejected = outcome.citationsRejected;
      proposed = outcome.citationsProposed;
    });
    const retrieval = RetrievalArtifactSchema.parse(await getJson(store, retrievalKey(state)));
    outcomes.push({
      golden,
      result,
      retrievedIds: retrieval.retrieved.map((pm) => pm.id),
      rawLogs: await getText(store, logsKey(state)),
      citationsProposed: proposed,
      citationsRejected: rejected,
    });
  }
  return outcomes;
}

