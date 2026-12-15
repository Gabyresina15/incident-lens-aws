/** Test log lines for a real run: case `clear-03` of `evals/golden.jsonl`. */
export const SAMPLE_CASE = {
  title: "Users cannot log in",
  service: "",
  inlineLogs: `2026-11-03T13:43:00.353Z INFO cart-api GET /cart 200 41ms
2026-11-03T13:43:01.394Z INFO deploy-agent heartbeat ok
2026-11-03T13:43:02.310Z INFO cart-api GET /cart 200 41ms
2026-11-03T13:43:03.989Z ERROR auth-service TLS handshake failed: certificate has expired (notAfter=2026-11-02T23:59:59Z)
2026-11-03T13:43:05.516Z INFO search-service reindex batch completed in 812ms
2026-11-03T13:43:05.669Z ERROR auth-service listener :8443 rejected 214 connections: x509 certificate expired
2026-11-03T13:43:06.753Z INFO health-check all targets healthy
2026-11-03T13:43:08.636Z ERROR web-bff token validation failed calling auth-service: x509: certificate has expired or is not yet valid
2026-11-03T13:43:09.696Z ERROR web-bff POST /login returned 502
2026-11-03T13:43:11.899Z INFO checkout-api GET /health 200 3ms`,
};
