import { buildEmfRecord, type MetricName, type PipelineState, PipelineStateSchema } from "@incidentlens/contracts";

/** Stub wrapper: validates the state, times the work and emits the stage metric. */
export function stage(metric: MetricName, work: (state: PipelineState) => Promise<void> = async () => {}) {
  return async (event: unknown): Promise<PipelineState> => {
    const state = PipelineStateSchema.parse(event);
    const started = Date.now();
    await work(state);
    console.log(JSON.stringify(buildEmfRecord({ [metric]: Date.now() - started })));
    return state;
  };
}
