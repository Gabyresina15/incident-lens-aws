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
| `vision` | Copies the log bundle; reads the screenshot with Converse. Falls back to log-only. | `logs.txt`, `vision.json` |
| `retrieve` | Parses and deduplicates logs (1-based line numbers, SHA-256); dense + BM25 fused with RRF, top 4. | `retrieval.json` |
| `diagnose` | Converse: causal graph, citations, runbook. | `diagnosis.json` |
| `verify` | Drops every citation whose quote is not verbatim in its source and everything that depended on it; abstains with `INSUFFICIENT_EVIDENCE` below the evidence threshold. | `result.json` |

Environment variables are listed in `.env.example`. `BEDROCK_MOCK=1` runs every handler with the deterministic mock.

## Evals

```bash
npm run eval:mock -w @incidentlens/evals   # offline, writes evals/report.md
npm run eval -w @incidentlens/evals        # live Bedrock (needs AWS credentials and BEDROCK_* variables), writes evals/report.live.md
```
