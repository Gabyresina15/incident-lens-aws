import { type IncidentInput, type PipelineState, RUNBOOKS_INDEX_KEY, RUNS_PREFIX } from "@incidentlens/contracts";
import { HeuristicMockBedrockPort } from "../src/bedrock/mock";
import { buildIndex, readCorpus, SAMPLE_CORPUS_DIR } from "../src/rag/ingest";
import type { ApiDeps } from "../src/runtime/deps";
import { MemoryObjectStore, putJson } from "../src/runtime/store";
import { MemoryTable } from "../src/runtime/table";

export const NOW = Date.UTC(2026, 10, 3, 12, 0, 0);
export const SCREENSHOT_KEY = "uploads/00000000-0000-4000-8000-000000000000/dashboard.png";

export const LOGS = [
  "2026-11-03T10:15:00.000Z INFO checkout-api GET /health 200 3ms",
  "2026-11-03T10:15:01.000Z FATAL orders-db remaining connection slots are reserved for roles with the SUPERUSER attribute",
  "",
  "2026-11-03T10:15:02.000Z ERROR checkout-api ConnectionAcquireTimeout: could not acquire a connection to orders-db after 5000ms",
  "2026-11-03T10:15:03.000Z ERROR api-gateway POST /checkout status=504 integration checkout-api timed out after 29000ms",
  "2026-11-03T10:15:04.000Z INFO health-check all targets healthy",
].join("\n");

export interface TestDeps extends ApiDeps {
  store: MemoryObjectStore;
  table: MemoryTable;
  logged: string[];
  executions: PipelineState[];
  clock: { now: number };
}

export function makeDeps(overrides: Partial<ApiDeps> = {}): TestDeps {
  const bedrock = new HeuristicMockBedrockPort();
  const logged: string[] = [];
  const executions: PipelineState[] = [];
  const clock = { now: NOW };
  return {
    store: new MemoryObjectStore(),
    table: new MemoryTable(),
    bedrock,
    config: bedrock.config,
    now: () => clock.now,
    log: (line) => logged.push(line),
    presignUpload: async (key, contentType) => ({
      url: "https://bucket.example/",
      fields: { key, "Content-Type": contentType },
    }),
    startExecution: async (state) => {
      executions.push(state);
    },
    ...overrides,
    logged,
    executions,
    clock,
  } as TestDeps;
}

export async function seedIndex(deps: TestDeps): Promise<void> {
  const index = await buildIndex(readCorpus(SAMPLE_CORPUS_DIR), deps.bedrock, deps.config.embedModelId);
  await putJson(deps.store, RUNBOOKS_INDEX_KEY, index);
}

export async function seedIncident(deps: TestDeps, input: IncidentInput, id = "inc_test-0001"): Promise<PipelineState> {
  const state = { incidentId: id, inputKey: `${RUNS_PREFIX}${id}/input.json`, cacheKey: "a".repeat(64) };
  await putJson(deps.store, state.inputKey, input);
  return state;
}

/** EMF records among the logged lines. */
export const emfRecords = (deps: TestDeps): Array<Record<string, unknown>> =>
  deps.logged.map((line) => JSON.parse(line) as Record<string, unknown>).filter((record) => "_aws" in record);
