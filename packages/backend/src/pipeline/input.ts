import { type IncidentInput, IncidentInputSchema, type PipelineState } from "@incidentlens/contracts";
import { getJson, type ObjectStore } from "../runtime/store";

export async function loadInput(store: ObjectStore, state: PipelineState): Promise<IncidentInput> {
  const json = await getJson(store, state.inputKey);
  if (json === undefined) throw new Error(`Incident input ${state.inputKey} not found`);
  return IncidentInputSchema.parse(json);
}
