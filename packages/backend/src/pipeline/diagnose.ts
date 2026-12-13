import type { PipelineState } from "@incidentlens/contracts";
import { EVIDENCE_CLOSE, EVIDENCE_OPEN } from "../bedrock/mock";
import { intEnv } from "../env";
import { logEvent } from "../observability/emf";
import type { PipelineDeps } from "../runtime/deps";
import { getJson, putJson } from "../runtime/store";
import {
  type DiagnosisArtifact,
  diagnosisKey,
  RetrievalArtifactSchema,
  retrievalKey,
  VisionArtifactSchema,
  visionKey,
} from "./artifacts";
import { ModelOutputTruncatedError } from "./errors";
import { loadInput } from "./input";
import { DIAGNOSE_SYSTEM } from "./prompts";

const DEFAULT_MAX_TOKENS = 4_096;

export async function runDiagnose(deps: PipelineDeps, state: PipelineState): Promise<DiagnosisArtifact> {
  const started = deps.now();
  const input = await loadInput(deps.store, state);
  const retrieval = RetrievalArtifactSchema.parse(await getJson(deps.store, retrievalKey(state)));
  const vision = VisionArtifactSchema.safeParse(await getJson(deps.store, visionKey(state))).data;

  const evidence = {
    incident: {
      title: input.title,
      service: input.service,
      description: input.description,
      occurredAt: input.occurredAt,
    },
    screenshot: vision?.mode === "VISION" ? vision.findings : null,
    logs: retrieval.evidence.map(({ lineNumber, level, service, raw, message, occurrences }) => ({
      lineNumber,
      level,
      service,
      raw,
      message,
      occurrences,
    })),
    // Sent as "text": a field called "excerpt" next to "quote" led the model to answer with the wrong key.
    postmortems: retrieval.retrieved.map(({ id, title, excerpt }) => ({ id, title, text: excerpt })),
  };

  const maxTokens = intEnv("DIAGNOSE_MAX_TOKENS", DEFAULT_MAX_TOKENS) || DEFAULT_MAX_TOKENS;
  const out = await deps.bedrock.converse({
    system: DIAGNOSE_SYSTEM,
    messages: [
      {
        role: "user",
        content: [
          {
            type: "text",
            text: `Diagnose this incident.\n${EVIDENCE_OPEN}${JSON.stringify(evidence)}${EVIDENCE_CLOSE}`,
          },
        ],
      },
    ],
    maxTokens,
    temperature: 0,
  });

  const artifact: DiagnosisArtifact = {
    text: out.text,
    stopReason: out.stopReason,
    usage: out.usage,
    durationMs: Math.max(0, Math.round(deps.now() - started)),
  };
  await putJson(deps.store, diagnosisKey(state), artifact);
  if (out.stopReason === "max_tokens") {
    logEvent("ERROR", "model output truncated", { maxTokens, outputTokens: out.usage.outputTokens }, deps.log);
    throw new ModelOutputTruncatedError(maxTokens);
  }
  return artifact;
}
