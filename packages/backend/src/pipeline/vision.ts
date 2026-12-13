import type { ContentBlock, IncidentInput, PipelineState } from "@incidentlens/contracts";
import { redact } from "../logs/redact";
import { logEvent } from "../observability/emf";
import type { PipelineDeps } from "../runtime/deps";
import { getText, putJson } from "../runtime/store";
import { logsKey, type VisionArtifact, type VisionFindings, VisionFindingsSchema, visionKey } from "./artifacts";
import { loadInput } from "./input";
import { extractJsonObject } from "./json";
import { VISION_SYSTEM } from "./prompts";

const VISION_MAX_TOKENS = 800;

type ImageFormat = Extract<ContentBlock, { type: "image" }>["format"];

/** The bytes decide; the file name is only a fallback, since clients may truncate the extension away. */
function imageFormat(key: string, bytes: Uint8Array): ImageFormat | undefined {
  const starts = (signature: number[], offset = 0) => signature.every((b, i) => bytes[offset + i] === b);
  if (starts([0x89, 0x50, 0x4e, 0x47])) return "png";
  if (starts([0xff, 0xd8, 0xff])) return "jpeg";
  if (starts([0x52, 0x49, 0x46, 0x46]) && starts([0x57, 0x45, 0x42, 0x50], 8)) return "webp";
  const ext = key.split(".").pop()?.toLowerCase();
  if (ext === "png" || ext === "webp") return ext;
  return ext === "jpg" || ext === "jpeg" ? "jpeg" : undefined;
}

/** Copies the log bundle next to the run: only this stage may read uploads/ before verification. */
async function materialiseLogs({ store }: PipelineDeps, state: PipelineState, input: IncidentInput): Promise<boolean> {
  let logs = input.logs;
  if (logs === undefined && input.logsKey) {
    logs = await getText(store, input.logsKey);
    if (logs === undefined) throw new Error(`Uploaded logs ${input.logsKey} not found`);
  }
  if (logs === undefined) return false;
  // Redaction keeps every line break, so citations still point at the user's line numbers.
  await store.put(logsKey(state), redact(logs), "text/plain");
  return true;
}

/** The model may copy a secret it read in the image, and the findings go on to the next prompt. */
const redactFindings = ({ summary, metrics, anomalies }: VisionFindings): VisionFindings => ({
  summary: redact(summary),
  metrics: metrics.map((m) => ({
    ...m,
    name: redact(m.name),
    value: typeof m.value === "string" ? redact(m.value) : m.value,
  })),
  anomalies: anomalies.map(redact),
});

async function analyse(deps: PipelineDeps, input: IncidentInput): Promise<Omit<VisionArtifact, "hasLogs" | "durationMs">> {
  const noUsage = { inputTokens: 0, outputTokens: 0 };
  if (!input.screenshotKey) return { mode: "LOG_ONLY", reason: "No screenshot provided", usage: noUsage };
  try {
    const bytes = await deps.store.get(input.screenshotKey);
    if (!bytes?.length) return { mode: "LOG_ONLY", reason: "Screenshot not found", usage: noUsage };
    const format = imageFormat(input.screenshotKey, bytes);
    if (!format) return { mode: "LOG_ONLY", reason: "Unsupported screenshot format", usage: noUsage };
    const out = await deps.bedrock.converse({
      system: VISION_SYSTEM,
      messages: [
        {
          role: "user",
          content: [
            { type: "image", format, bytes: new Uint8Array(bytes) },
            { type: "text", text: `Incident: ${input.title}. Extract the metrics and anomalies shown.` },
          ],
        },
      ],
      maxTokens: VISION_MAX_TOKENS,
      temperature: 0,
    });
    const json = extractJsonObject(out.text);
    if (json === undefined) return { mode: "LOG_ONLY", reason: "Vision output was not JSON", usage: out.usage };
    return { mode: "VISION", findings: redactFindings(VisionFindingsSchema.parse(json)), usage: out.usage };
  } catch (error) {
    const reason = `Vision call failed: ${error instanceof Error ? error.message : String(error)}`;
    logEvent("WARN", "vision degraded to log-only", { reason }, deps.log);
    return { mode: "LOG_ONLY", reason: reason.slice(0, 500), usage: noUsage };
  }
}

/** Never fails because of the screenshot: without usable vision output the pipeline continues on logs alone. */
export async function runVision(deps: PipelineDeps, state: PipelineState): Promise<VisionArtifact> {
  const started = deps.now();
  const input = await loadInput(deps.store, state);
  const hasLogs = await materialiseLogs(deps, state, input);
  const analysis = await analyse(deps, input);
  const artifact: VisionArtifact = { ...analysis, hasLogs, durationMs: Math.max(0, Math.round(deps.now() - started)) };
  await putJson(deps.store, visionKey(state), artifact);
  return artifact;
}
