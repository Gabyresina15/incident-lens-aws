import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { loadBedrockConfig } from "@incidentlens/contracts";
import { MOCK_EMBED_MODEL_ID } from "@incidentlens/backend";
import { loadGolden } from "./golden";
import { computeMetrics } from "./metrics";
import { renderReport } from "./report";
import { runEval } from "./run";

const { values } = parseArgs({
  options: { mock: { type: "boolean", default: false }, out: { type: "string" }, "corpus-dir": { type: "string" } },
});
const mode = values.mock ? "mock" : "live";
const defaultOut = mode === "mock" ? "../report.md" : "../report.live.md";
const out = values.out ?? fileURLToPath(new URL(defaultOut, import.meta.url));

const outcomes = await runEval(loadGolden(), { mode, corpusDir: values["corpus-dir"] });
const metrics = computeMetrics(outcomes);
const config = loadBedrockConfig();
writeFileSync(
  out,
  renderReport(outcomes, metrics, {
    mode,
    modelId: mode === "mock" ? "mock" : config.modelId,
    embedModelId: mode === "mock" ? MOCK_EMBED_MODEL_ID : config.embedModelId,
  }),
);
console.log(JSON.stringify({ mode, report: out, ...metrics }, null, 2));
