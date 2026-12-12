# IncidentLens v2 — Synthetic Corpus & Demo Bundles

- `postmortems/postmortems.json`: 40 synthetic AWS incident postmortems (`PM-01` through `PM-40`) with zero PII.
- `demos/`: 3 self-contained demo incident bundles (`checkout-db-outage`, `auth-throttling-spike`, `insufficient-evidence-abstention`), each containing:
  - `logs.json`: 320–350 structured JSON log entries (`timestamp`, `service`, `level`, `message`, `requestId`)
  - `alarm-chart.svg`: CloudWatch alarm metric visualization
  - `result.json`: `IncidentResult` payload validated against `@incidentlens/contracts`

Run verification:
```bash
npm run verify --workspace=@incidentlens/corpus
```
