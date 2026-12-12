import type { ContentBlock, IncidentInput, PipelineState } from "@incidentlens/contracts";
import { logEvent } from "../observability/emf";
import type { PipelineDeps } from "../runtime/deps";
import { getText, putJson } from "../runtime/store";
import { logsKey, type VisionArtifact, VisionFindingsSchema, visionKey } from "./artifacts";
import { loadInput } from "./input";
import { extractJsonObject } from "./json";

const VISION_MAX_TOKENS = 800;

const SYSTEM = `You read monitoring dashboards and incident screenshots for an SRE team.
Report only what is visible. Respond with one JSON object and nothing else:
{"summary": string, "metrics": [{"name": string, "value": number|string, "unit": string}], "anomalies": [string]}`;

type ImageFormat = Extract<ContentBlock, { type: "image" }>["format"];

function imageFormat(key: string): ImageFormat | undefined {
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
  await store.put(logsKey(state), logs, "text/plain");
  return true;
}

async function analyse(deps: PipelineDeps, input: IncidentInput): Promise<Omit<VisionArtifact, "hasLogs" | "durationMs">> {
  const noUsage = { inputTokens: 0, outputTokens: 0 };
  if (!input.screenshotKey) return { mode: "LOG_ONLY", reason: "No screenshot provided", usage: noUsage };
  try {
    const format = imageFormat(input.screenshotKey);
    if (!format) return { mode: "LOG_ONLY", reason: "Unsupported screenshot format", usage: noUsage };
    const bytes = await deps.store.get(input.screenshotKey);
    if (!bytes?.length) return { mode: "LOG_ONLY", reason: "Screenshot not found", usage: noUsage };
    const out = await deps.bedrock.converse({
      system: SYSTEM,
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
    return { mode: "VISION", findings: VisionFindingsSchema.parse(json), usage: out.usage };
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
