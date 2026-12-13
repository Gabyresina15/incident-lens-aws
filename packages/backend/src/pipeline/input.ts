import { type IncidentInput, IncidentInputSchema, type PipelineState } from "@incidentlens/contracts";
import { redact } from "../logs/redact";
import { getJson, type ObjectStore } from "../runtime/store";

export async function loadInput(store: ObjectStore, state: PipelineState): Promise<IncidentInput> {
  const json = await getJson(store, state.inputKey);
  if (json === undefined) throw new Error(`Incident input ${state.inputKey} not found`);
  const input = IncidentInputSchema.parse(json);
  // Every stage reads the input through here, so no free text reaches a model unredacted.
  const clean = (value: string | undefined) => (value === undefined ? undefined : redact(value));
  return {
    ...input,
    title: redact(input.title),
    service: clean(input.service),
    description: clean(input.description),
    logs: clean(input.logs),
  };
}
