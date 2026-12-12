import { type IncidentResult, type PipelineState, PipelineStateSchema } from "@incidentlens/contracts";
import { emitMetrics } from "../observability/emf";
import { traced } from "../observability/xray";
import type { PipelineDeps } from "../runtime/deps";
import { runDiagnose } from "./diagnose";
import { runRetrieve } from "./retrieve";
import { runVerify, type VerifyOutcome } from "./verify";
import { runVision } from "./vision";

type StageHandler = (event: unknown) => Promise<PipelineState>;

/** Each stage validates the state, does its work inside an X-Ray subsegment and emits its EMF metrics. */
export const visionHandler = (deps: () => PipelineDeps): StageHandler => async (event) => {
  const state = PipelineStateSchema.parse(event);
  const artifact = await traced("Stage.Vision", () => runVision(deps(), state));
  const tokens = artifact.usage.inputTokens + artifact.usage.outputTokens;
  emitMetrics({ VisionMs: artifact.durationMs, ...(tokens ? { Tokens: tokens } : {}) }, deps().log);
  return state;
};

export const retrieveHandler = (deps: () => PipelineDeps): StageHandler => async (event) => {
  const state = PipelineStateSchema.parse(event);
  const artifact = await traced("Stage.Retrieve", () => runRetrieve(deps(), state));
  emitMetrics({ RagMs: artifact.durationMs, RrfScore: artifact.retrieved[0]?.rrfScore ?? 0 }, deps().log);
  return state;
};

export const diagnoseHandler = (deps: () => PipelineDeps): StageHandler => async (event) => {
  const state = PipelineStateSchema.parse(event);
  const artifact = await traced("Stage.Diagnose", () => runDiagnose(deps(), state));
  emitMetrics(
    { ConverseMs: artifact.durationMs, Tokens: artifact.usage.inputTokens + artifact.usage.outputTokens },
    deps().log,
  );
  return state;
};

export const verifyHandler = (deps: () => PipelineDeps): StageHandler => async (event) => {
  const state = PipelineStateSchema.parse(event);
  const outcome = await traced("Stage.Verify", () => runVerify(deps(), state));
  emitMetrics({ CitationsRejected: outcome.citationsRejected }, deps().log);
  return state;
};

/** The four stages in the order the state machine runs them. Used by tests, evals and local runs. */
export async function runPipeline(
  deps: PipelineDeps,
  state: PipelineState,
  onVerified?: (outcome: VerifyOutcome) => void,
): Promise<IncidentResult> {
  let current: unknown = state;
  for (const stage of [visionHandler, retrieveHandler, diagnoseHandler]) current = await stage(() => deps)(current);
  const checked = PipelineStateSchema.parse(current);
  const outcome = await runVerify(deps, checked);
  emitMetrics({ CitationsRejected: outcome.citationsRejected }, deps.log);
  onVerified?.(outcome);
  return outcome.result;
}
