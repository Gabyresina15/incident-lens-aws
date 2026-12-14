import type { StageName } from "@incidentlens/contracts";

/** The states of the Step Functions pipeline, in order, with the timing each one reports. */
export const PIPELINE_STAGES = [
  { state: "Vision", timing: "VISION" },
  { state: "Retrieve", timing: "RAG" },
  { state: "Diagnose", timing: "CONVERSE" },
  { state: "Verify", timing: "VERIFY" },
] as const satisfies ReadonlyArray<{ state: string; timing: StageName }>;
