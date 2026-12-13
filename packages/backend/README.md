# @incidentlens/backend

Lambdas of the IncidentLens pipeline. Types and limits come from `@incidentlens/contracts`.

```bash
npm run typecheck
npm run build      # bundles every handler with esbuild into dist/handlers/
npm test           # offline, no AWS credentials
npm run ingest -- --corpus-dir ../../corpus --out dist/runbooks-index.json   # live Titan embeddings
npm run ingest -- --mock                                                    # offline
```

`ingest` reads postmortems (`.md` with `id`/`title` front matter, `.json`, `.jsonl`; ids `PM-<n>`) and
writes `runbooks-index.json`, which goes in the root of the artifacts bucket. Without `--corpus-dir`
it reads the 40 postmortems in `corpus/`; `fixtures/corpus/` (12 samples) is what the mock evals use.

## Stages

| Handler | Does | Writes to `runs/<incidentId>/` |
| --- | --- | --- |
| `vision` | Redacts and copies the log bundle; reads the screenshot with Converse. Falls back to log-only. | `logs.txt`, `vision.json` |
| `retrieve` | Parses and deduplicates logs (1-based line numbers, SHA-256); dense + BM25 fused with RRF, top 4. | `retrieval.json` |
| `diagnose` | Converse: causal graph, citations, runbook. Fails if the answer hits `DIAGNOSE_MAX_TOKENS` (4096). | `diagnosis.json` |
| `verify` | Drops every citation whose quote is not verbatim in its source and everything that depended on it; abstains with `INSUFFICIENT_EVIDENCE` below the evidence threshold. | `result.json` |

Runbook steps must be on the read-only allow list in `src/pipeline/command-policy.ts`. Results are cached by evidence,
models, prompts, verification rules and runbook index. Environment variables are listed in `.env.example`. `BEDROCK_MOCK=1` runs every handler with the deterministic mock.

## Evals

```bash
npm run eval:mock -w @incidentlens/evals   # offline, writes evals/report.md
npm run eval -w @incidentlens/evals        # live model, writes evals/report.live.md
```

Live evals run the pipeline locally with in-memory storage; only the model calls leave the machine.

## Inference provider

`LLM_PROVIDER=bedrock` (default) uses `AwsBedrockPort` and needs AWS credentials and the `BEDROCK_*`
variables. `LLM_PROVIDER=gemini` uses `GeminiPort` (REST, no SDK) behind the same `BedrockPort` interface:

- Lambda reads the key from the Secrets Manager secret named by `GEMINI_SECRET_NAME`; local runs use `GEMINI_API_KEY`.
- Gemini and Titan vectors are not comparable: run `ingest` again and upload the index after switching.
  With a mismatched index, retrieval falls back to lexical search.
- Defaults: `gemini-3.5-flash-lite` and `gemini-embedding-2` (512 dimensions).
