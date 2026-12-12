import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { loadBedrockConfig } from "@incidentlens/contracts";
import { createLlmPort, MOCK_EMBED_MODEL_ID, parseLlmProvider } from "@incidentlens/backend";
import { loadGolden } from "./golden";
import { computeMetrics } from "./metrics";
import { renderReport } from "./report";
import { runEval } from "./run";

const { values } = parseArgs({
  options: { mock: { type: "boolean", default: false }, out: { type: "string" } },
});
const mode = values.mock ? "mock" : "live";
const defaultOut = mode === "mock" ? "../report.md" : "../report.live.md";
const out = values.out ?? fileURLToPath(new URL(defaultOut, import.meta.url));

const outcomes = await runEval(loadGolden(), { mode });
const metrics = computeMetrics(outcomes);
const provider = mode === "mock" ? "bedrock" : parseLlmProvider(process.env.LLM_PROVIDER);
const config = mode === "mock" ? loadBedrockConfig() : createLlmPort().config;
writeFileSync(
  out,
  renderReport(outcomes, metrics, {
    mode,
    provider,
    modelId: mode === "mock" ? "mock" : config.modelId,
    embedModelId: mode === "mock" ? MOCK_EMBED_MODEL_ID : config.embedModelId,
  }),
);
console.log(JSON.stringify({ mode, ...(mode === "live" && { provider }), report: out, ...metrics }, null, 2));
