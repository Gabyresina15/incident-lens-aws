/** npm run ingest -- [--corpus-dir <dir>] [--out <file>] [--mock]; LLM_PROVIDER picks the embedding model. */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { RUNBOOKS_INDEX_KEY } from "@incidentlens/contracts";
import { HeuristicMockBedrockPort, MOCK_EMBED_MODEL_ID } from "../bedrock/mock";
import { createLlmPort } from "../llm/factory";
import { buildIndex, readCorpus, SAMPLE_CORPUS_DIR } from "./ingest";

const repoRoot = fileURLToPath(new URL("../../../../", import.meta.url));
// npm runs the script from packages/backend; relative paths are meant from where the user typed the command.
const cwd = process.env.INIT_CWD ?? process.cwd();

const { values } = parseArgs({
  options: {
    "corpus-dir": { type: "string" },
    out: { type: "string" },
    mock: { type: "boolean", default: false },
  },
});

let corpusDir = values["corpus-dir"] ? resolve(cwd, values["corpus-dir"]) : resolve(repoRoot, "corpus");
let corpus = readCorpus(corpusDir);
if (corpus.length === 0 && !values["corpus-dir"]) {
  console.warn(`No postmortems in ${corpusDir}; using the built-in sample corpus.`);
  corpusDir = SAMPLE_CORPUS_DIR;
  corpus = readCorpus(corpusDir);
}
if (corpus.length === 0) throw new Error(`No postmortems found in ${corpusDir}`);

const mock = values.mock || process.env.BEDROCK_MOCK === "1";
const bedrock = mock ? new HeuristicMockBedrockPort() : createLlmPort();
const index = await buildIndex(corpus, bedrock, mock ? MOCK_EMBED_MODEL_ID : bedrock.config.embedModelId);

const out = resolve(cwd, values.out ?? resolve(repoRoot, "packages/backend/dist", RUNBOOKS_INDEX_KEY));
mkdirSync(dirname(out), { recursive: true });
const json = JSON.stringify(index);
writeFileSync(out, json);
console.log(
  `Indexed ${index.documents.length} postmortems from ${corpusDir} with ${index.embedModelId} -> ${out} (${Buffer.byteLength(json)} bytes)`,
);
if (mock) console.warn("Mock embeddings: this index is for offline use, not for the deployed pipeline.");
else console.log(`Upload it to the artifacts bucket root as ${RUNBOOKS_INDEX_KEY}.`);
