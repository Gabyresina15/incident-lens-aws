import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { IncidentResultSchema, normalizedRrf, type IncidentResult, type ParsedLogLine } from "@incidentlens/contracts";

interface RawLogEntry {
  timestamp: string;
  service: string;
  level: "DEBUG" | "INFO" | "WARN" | "ERROR" | "FATAL";
  message: string;
  requestId: string;
}

interface PostmortemRecord {
  id: string;
  title: string;
  service: string;
  symptoms: string[];
  root_cause: string;
  runbook_cli: string[];
  tags: string[];
}

const here = dirname(fileURLToPath(import.meta.url));
const corpusDir = join(here, "..");
const demosDir = join(corpusDir, "demos");

const postmortems = JSON.parse(
  readFileSync(join(corpusDir, "postmortems", "postmortems.json"), "utf8"),
) as PostmortemRecord[];

const findPm = (id: string): PostmortemRecord => {
  const found = postmortems.find((p) => p.id === id);
  if (!found) throw new Error(`Missing postmortem ${id}`);
  return found;
};

const pad = (n: number, size = 4) => String(n).padStart(size, "0");

const isoAt = (baseMs: number, offsetMs: number) => new Date(baseMs + offsetMs).toISOString();

const formatRaw = (entry: RawLogEntry): string =>
  `${entry.timestamp} ${entry.level} ${entry.service} [${entry.requestId}] ${entry.message}`;

const toParsedLog = (entry: RawLogEntry, lineNumber: number): ParsedLogLine => ({
  lineNumber,
  raw: formatRaw(entry),
  timestamp: entry.timestamp,
  level: entry.level,
  service: entry.service,
  message: entry.message,
});

const writeLogsJson = (dir: string, entries: RawLogEntry[]) => {
  const lines = entries.map((e) => `  ${JSON.stringify(e)}`);
  writeFileSync(join(dir, "logs.json"), `[\n${lines.join(",\n")}\n]\n`, "utf8");
};

const buildSvgChart = (opts: {
  title: string;
  subtitle: string;
  metricName: string;
  thresholdLabel: string;
  thresholdY: number;
  points: Array<{ label: string; y: number }>;
  accentColor: string;
  statusLabel: string;
}) => {
  const width = 760;
  const height = 280;
  const left = 56;
  const right = 730;
  const top = 58;
  const bottom = 232;
  const plotW = right - left;
  const plotH = bottom - top;

  const coords = opts.points.map((pt, idx) => {
    const x = left + (idx / Math.max(1, opts.points.length - 1)) * plotW;
    const y = bottom - (Math.max(0, Math.min(100, pt.y)) / 100) * plotH;
    return { x: Number(x.toFixed(1)), y: Number(y.toFixed(1)), label: pt.label };
  });

  const linePath = coords.map((c, i) => `${i === 0 ? "M" : "L"}${c.x},${c.y}`).join(" ");
  const areaPath = `${linePath} L${right},${bottom} L${left},${bottom} Z`;
  const threshY = Number((bottom - (opts.thresholdY / 100) * plotH).toFixed(1));

  const xLabels = coords
    .filter((_, idx) => idx % 2 === 0 || idx === coords.length - 1)
    .map(
      (c) =>
        `<text x="${c.x}" y="${bottom + 20}" fill="#94a3b8" font-family="ui-monospace, monospace" font-size="11" text-anchor="middle">${c.label}</text>`,
    )
    .join("\n  ");

  const dots = coords
    .map((c) => `<circle cx="${c.x}" cy="${c.y}" r="3.5" fill="${opts.accentColor}" />`)
    .join("\n  ");

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="${opts.title}">
  <defs>
    <linearGradient id="spikeFill" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="${opts.accentColor}" stop-opacity="0.38" />
      <stop offset="100%" stop-color="${opts.accentColor}" stop-opacity="0.02" />
    </linearGradient>
  </defs>
  <rect width="${width}" height="${height}" rx="12" fill="#0b1220" stroke="#1e293b" />
  <text x="24" y="28" fill="#f8fafc" font-family="ui-sans-serif, system-ui, sans-serif" font-size="15" font-weight="700">${opts.title}</text>
  <text x="24" y="45" fill="#94a3b8" font-family="ui-sans-serif, system-ui, sans-serif" font-size="11">${opts.subtitle} · Metric: ${opts.metricName}</text>
  <rect x="572" y="16" width="164" height="24" rx="6" fill="#1e293b" stroke="${opts.accentColor}" stroke-opacity="0.7" />
  <text x="654" y="32" fill="${opts.accentColor}" font-family="ui-monospace, monospace" font-size="11" font-weight="700" text-anchor="middle">${opts.statusLabel}</text>

  <line x1="${left}" y1="${top}" x2="${right}" y2="${top}" stroke="#1e293b" stroke-dasharray="3 3" />
  <line x1="${left}" y1="${(top + bottom) / 2}" x2="${right}" y2="${(top + bottom) / 2}" stroke="#1e293b" stroke-dasharray="3 3" />
  <line x1="${left}" y1="${bottom}" x2="${right}" y2="${bottom}" stroke="#334155" />
  <line x1="${left}" y1="${top}" x2="${left}" y2="${bottom}" stroke="#334155" />

  <text x="${left - 8}" y="${top + 4}" fill="#64748b" font-family="ui-monospace, monospace" font-size="10" text-anchor="end">100%</text>
  <text x="${left - 8}" y="${(top + bottom) / 2 + 4}" fill="#64748b" font-family="ui-monospace, monospace" font-size="10" text-anchor="end">50%</text>
  <text x="${left - 8}" y="${bottom + 4}" fill="#64748b" font-family="ui-monospace, monospace" font-size="10" text-anchor="end">0%</text>

  <line x1="${left}" y1="${threshY}" x2="${right}" y2="${threshY}" stroke="#f59e0b" stroke-width="1.5" stroke-dasharray="6 4" />
  <text x="${right - 4}" y="${threshY - 6}" fill="#fbbf24" font-family="ui-monospace, monospace" font-size="10" text-anchor="end">${opts.thresholdLabel}</text>

  <path d="${areaPath}" fill="url(#spikeFill)" />
  <path d="${linePath}" fill="none" stroke="${opts.accentColor}" stroke-width="2.5" stroke-linejoin="round" />
  ${dots}
  ${xLabels}
</svg>\n`;
};

// -----------------------------------------------------------------------------
// DEMO 1: checkout-db-outage
// -----------------------------------------------------------------------------
{
  const dir = join(demosDir, "checkout-db-outage");
  mkdirSync(dir, { recursive: true });
  const baseMs = Date.parse("2026-12-10T14:00:00.000Z");
  const totalLines = 340;

  const special = new Map<number, RawLogEntry>([
    [
      12,
      {
        timestamp: "2026-12-10T14:02:03.118Z",
        service: "PaymentsDB",
        level: "INFO",
        requestId: "req-chk-0012",
        message: "process 4121 still waiting for ShareLock on transaction 88213 after 1000.092 ms",
      },
    ],
    [
      48,
      {
        timestamp: "2026-12-10T14:02:41.530Z",
        service: "PaymentsDB",
        level: "INFO",
        requestId: "req-batch-0048",
        message: "duration: 38214.771 ms  statement: UPDATE ledger_entries SET reconciled = true WHERE batch_date = '2026-12-09'",
      },
    ],
    [
      125,
      {
        timestamp: "2026-12-10T14:03:05.902Z",
        service: "PaymentsDB",
        level: "FATAL",
        requestId: "req-chk-0125",
        message: "remaining connection slots are reserved for roles with the SUPERUSER attribute",
      },
    ],
    [
      164,
      {
        timestamp: "2026-12-10T14:03:09.244Z",
        service: "CheckoutLambda",
        level: "ERROR",
        requestId: "req-chk-0164",
        message: "ConnectionAcquireTimeout: could not acquire a connection to payments-db after 5000ms (pool size=10, waiting=37)",
      },
    ],
    [
      218,
      {
        timestamp: "2026-12-10T14:03:27.901Z",
        service: "CheckoutLambda",
        level: "ERROR",
        requestId: "req-chk-0218",
        message: "Task timed out after 29.00 seconds",
      },
    ],
    [
      241,
      {
        timestamp: "2026-12-10T14:03:28.012Z",
        service: "API-GW",
        level: "ERROR",
        requestId: "req-chk-0241",
        message: "POST /checkout status=504 integrationLatencyMs=29001 responseLatencyMs=29012",
      },
    ],
  ]);

  const entries: RawLogEntry[] = [];
  for (let i = 1; i <= totalLines; i++) {
    const hit = special.get(i);
    if (hit) {
      entries.push(hit);
      continue;
    }
    const ts = isoAt(baseMs, i * 820);
    const req = `req-chk-${pad(i)}`;
    if (i < 110) {
      entries.push({
        timestamp: ts,
        service: i % 3 === 0 ? "API-GW" : i % 3 === 1 ? "CheckoutLambda" : "PaymentsDB",
        level: "INFO",
        requestId: req,
        message:
          i % 3 === 0
            ? `POST /checkout status=200 responseLatencyMs=${110 + (i % 45)}`
            : i % 3 === 1
              ? `Checkout transaction committed order=ord-${pad(1000 + i)} durationMs=${88 + (i % 25)}`
              : `pg_stat_activity active_connections=${38 + (i % 55)}`,
      });
    } else if (i < 260) {
      entries.push({
        timestamp: ts,
        service: i % 3 === 0 ? "API-GW" : i % 3 === 1 ? "CheckoutLambda" : "PaymentsDB",
        level: i % 4 === 0 ? "ERROR" : "WARN",
        requestId: req,
        message:
          i % 3 === 0
            ? "POST /checkout status=504 upstream_timeout=29000ms"
            : i % 3 === 1
              ? "Waiting on PostgreSQL connection pool slot (queue_depth=34)"
              : "Lock wait exceeded deadlock_timeout=1000ms on table ledger_entries",
      });
    } else {
      entries.push({
        timestamp: ts,
        service: i % 2 === 0 ? "CheckoutLambda" : "API-GW",
        level: "INFO",
        requestId: req,
        message: i % 2 === 0 ? "Circuit breaker half-open check completed" : "GET /healthz status=200 responseLatencyMs=12",
      });
    }
  }

  writeLogsJson(dir, entries);
  writeFileSync(
    join(dir, "alarm-chart.svg"),
    buildSvgChart({
      title: "CloudWatch Alarm: PaymentsDB-Connections-And-504-Spike",
      subtitle: "us-east-1 · 2026-12-10 14:00–14:05 UTC",
      metricName: "DatabaseConnections % / 504 Rate",
      thresholdLabel: "Alarm Threshold (80%)",
      thresholdY: 80,
      accentColor: "#f43f5e",
      statusLabel: "ALARM · BREACH",
      points: [
        { label: "14:00", y: 24 },
        { label: "14:00:30", y: 27 },
        { label: "14:01", y: 31 },
        { label: "14:01:30", y: 44 },
        { label: "14:02", y: 76 },
        { label: "14:02:30", y: 94 },
        { label: "14:03", y: 99 },
        { label: "14:03:30", y: 98 },
        { label: "14:04", y: 89 },
        { label: "14:04:30", y: 62 },
      ],
    }),
    "utf8",
  );

  const pm19 = findPm("PM-19");
  const contextIndices = [11, 12, 47, 48, 124, 125, 163, 164, 217, 218, 240, 241];
  const parsedLogs: ParsedLogLine[] = contextIndices.map((ln) => toParsedLog(entries[ln - 1]!, ln));

  const result: IncidentResult = {
    schemaVersion: "2.0",
    incidentId: "inc_demo-checkout-db-outage",
    status: "DIAGNOSED",
    createdAt: "2026-12-10T14:05:12.000Z",
    title: "Checkout 504 outage from PaymentsDB lock contention",
    summary:
      "A 38.2 s unbatched ledger reconciliation UPDATE on PaymentsDB held row locks, exhausting all PostgreSQL connection slots. CheckoutLambda hit ConnectionAcquireTimeout and 29 s task timeouts, causing API-GW to return HTTP 504.",
    confidence: 0.93,
    causalGraph: {
      rootCauseNodeId: "payments-db",
      nodes: [
        {
          id: "payments-db",
          label: "PaymentsDB connection exhaustion",
          service: "PaymentsDB",
          kind: "DATABASE",
          role: "ROOT_CAUSE",
          confidence: 0.94,
          summary: "38.2 s reconciliation UPDATE held ShareLocks and exhausted connection slots.",
          citationIds: ["c-lock", "c-update", "c-slots", "c-pm19"],
        },
        {
          id: "checkout-lambda",
          label: "CheckoutLambda acquire & task timeouts",
          service: "CheckoutLambda",
          kind: "LAMBDA",
          role: "PROPAGATION",
          confidence: 0.95,
          summary: "Pool acquire timed out after 5000 ms, stalling invocations to the 29 s Lambda limit.",
          citationIds: ["c-acquire", "c-timeout"],
        },
        {
          id: "api-gw",
          label: "API-GW POST /checkout 504s",
          service: "API-GW",
          kind: "API_GATEWAY",
          role: "SYMPTOM",
          confidence: 0.98,
          summary: "Gateway returned HTTP 504 after integrationLatencyMs reached 29001 ms.",
          citationIds: ["c-504"],
        },
      ],
      edges: [
        {
          id: "e-db-lambda",
          source: "payments-db",
          target: "checkout-lambda",
          label: "pool slots exhausted",
          confidence: 0.94,
          citationIds: ["c-slots", "c-acquire"],
        },
        {
          id: "e-lambda-apigw",
          source: "checkout-lambda",
          target: "api-gw",
          label: "29s integration timeout",
          confidence: 0.97,
          citationIds: ["c-timeout", "c-504"],
        },
      ],
    },
    parsedLogs,
    retrievedPostmortems: [
      {
        id: pm19.id,
        title: pm19.title,
        excerpt: pm19.root_cause,
        rrfScore: Number(normalizedRrf([1, 2]).toFixed(4)),
        denseRank: 1,
        lexicalRank: 2,
      },
    ],
    citations: [
      { id: "c-lock", sourceType: "LOG", lineNumber: 12, quote: "still waiting for ShareLock on transaction 88213" },
      { id: "c-update", sourceType: "LOG", lineNumber: 48, quote: "duration: 38214.771 ms  statement: UPDATE ledger_entries" },
      { id: "c-slots", sourceType: "LOG", lineNumber: 125, quote: "remaining connection slots are reserved" },
      { id: "c-acquire", sourceType: "LOG", lineNumber: 164, quote: "could not acquire a connection to payments-db after 5000ms" },
      { id: "c-timeout", sourceType: "LOG", lineNumber: 218, quote: "Task timed out after 29.00 seconds" },
      { id: "c-504", sourceType: "LOG", lineNumber: 241, quote: "status=504 integrationLatencyMs=29001" },
      { id: "c-pm19", sourceType: "POSTMORTEM", postmortemId: "PM-19", quote: "PaymentsDB ran out of connections" },
    ],
    runbook: {
      title: "Mitigate PaymentsDB connection exhaustion",
      steps: [
        {
          order: 1,
          title: "Verify RDS DatabaseConnections saturation",
          command:
            "aws cloudwatch get-metric-statistics --namespace AWS/RDS --metric-name DatabaseConnections --dimensions Name=DBInstanceIdentifier,Value=payments-db --start-time 2026-12-10T13:50:00Z --end-time 2026-12-10T14:20:00Z --period 60 --statistics Maximum",
          readOnly: true,
          verified: true,
          citationIds: ["c-slots"],
        },
        {
          order: 2,
          title: "Inspect CheckoutLambda ConnectionAcquireTimeout events",
          command:
            "aws logs filter-log-events --log-group-name /aws/lambda/CheckoutLambda --filter-pattern ConnectionAcquireTimeout --start-time 1796910600000",
          readOnly: true,
          verified: true,
          citationIds: ["c-acquire"],
        },
        {
          order: 3,
          title: "Disable nightly reconciliation rule while batching SQL",
          command: "aws events disable-rule --name ledger-reconciliation-nightly",
          readOnly: false,
          verified: true,
          citationIds: ["c-update", "c-pm19"],
        },
      ],
    },
    rejectedClaims: [
      {
        id: "r-nat-port",
        claim: "VPC NAT Gateway SNAT port exhaustion caused CheckoutLambda timeouts.",
        reason: "NO_SUPPORTING_EVIDENCE",
        detail: "Logs show PostgreSQL ShareLock waits and connection slot exhaustion; no NAT or ETIMEDOUT errors appear.",
      },
      {
        id: "r-unsafe-reboot",
        claim: "Force immediate DB reboot via chained shell command.",
        reason: "UNSAFE_COMMAND",
        detail: "Stripped unverified mutating command containing disallowed shell chaining.",
      },
    ],
    timings: [
      { stage: "VISION", durationMs: 1720 },
      { stage: "RAG", durationMs: 390 },
      { stage: "CONVERSE", durationMs: 3640 },
      { stage: "VERIFY", durationMs: 42 },
    ],
    usage: { inputTokens: 6480, outputTokens: 1210 },
    modelId: "us.amazon.nova-pro-v1:0",
  };

  IncidentResultSchema.parse(result);
  writeFileSync(join(dir, "result.json"), `${JSON.stringify(result, null, 2)}\n`, "utf8");
}

// -----------------------------------------------------------------------------
// DEMO 2: auth-throttling-spike
// -----------------------------------------------------------------------------
{
  const dir = join(demosDir, "auth-throttling-spike");
  mkdirSync(dir, { recursive: true });
  const baseMs = Date.parse("2026-12-11T09:14:00.000Z");
  const totalLines = 350;

  const special = new Map<number, RawLogEntry>([
    [
      34,
      {
        timestamp: "2026-12-11T09:14:42.110Z",
        service: "AuthLambda",
        level: "WARN",
        requestId: "req-auth-0034",
        message: "Refresh burst detected from clientBuild=4.2.0 without backoff jitter (rate=410 req/s)",
      },
    ],
    [
      89,
      {
        timestamp: "2026-12-11T09:15:18.405Z",
        service: "SessionsTable",
        level: "ERROR",
        requestId: "req-auth-0089",
        message: "ProvisionedThroughputExceededException: The level of configured provisioned throughput for the table was exceeded on pk=SESSION#guest",
      },
    ],
    [
      142,
      {
        timestamp: "2026-12-11T09:15:54.812Z",
        service: "SessionsTable",
        level: "WARN",
        requestId: "req-auth-0142",
        message: "WriteThrottleEvents exceeded threshold=50 observed=412 on partition shard-01",
      },
    ],
    [
      187,
      {
        timestamp: "2026-12-11T09:16:19.004Z",
        service: "AuthLambda",
        level: "ERROR",
        requestId: "req-auth-0187",
        message: "ThrottlingException: DynamoDB PutItem failed after 3 retries on SessionsTable",
      },
    ],
    [
      233,
      {
        timestamp: "2026-12-11T09:16:48.622Z",
        service: "AuthLambda",
        level: "ERROR",
        requestId: "req-auth-0233",
        message: "Lambda execution delayed: retry backoff saturated concurrency pool (active=92)",
      },
    ],
    [
      276,
      {
        timestamp: "2026-12-11T09:17:12.190Z",
        service: "API-GW",
        level: "ERROR",
        requestId: "req-auth-0276",
        message: "POST /auth/refresh status=429 clientBuild=4.2.0 integrationLatencyMs=1840",
      },
    ],
    [
      298,
      {
        timestamp: "2026-12-11T09:17:29.551Z",
        service: "API-GW",
        level: "ERROR",
        requestId: "req-auth-0298",
        message: "POST /auth/refresh status=503 service_unavailable_throttle",
      },
    ],
  ]);

  const entries: RawLogEntry[] = [];
  for (let i = 1; i <= totalLines; i++) {
    const hit = special.get(i);
    if (hit) {
      entries.push(hit);
      continue;
    }
    const ts = isoAt(baseMs, i * 790);
    const req = `req-auth-${pad(i)}`;
    if (i < 75) {
      entries.push({
        timestamp: ts,
        service: i % 2 === 0 ? "API-GW" : "AuthLambda",
        level: "INFO",
        requestId: req,
        message: i % 2 === 0 ? `POST /auth/refresh status=200 responseLatencyMs=${32 + (i % 19)}` : "JWT refresh token verified via cache",
      });
    } else if (i < 310) {
      entries.push({
        timestamp: ts,
        service: i % 3 === 0 ? "API-GW" : i % 3 === 1 ? "AuthLambda" : "SessionsTable",
        level: i % 3 === 2 ? "ERROR" : "WARN",
        requestId: req,
        message:
          i % 3 === 0
            ? "POST /auth/refresh status=429 retry_after=1s"
            : i % 3 === 1
              ? "Retrying DynamoDB PutItem on pk=SESSION#guest"
              : "Partition shard-01 write capacity throttled",
      });
    } else {
      entries.push({
        timestamp: ts,
        service: "API-GW",
        level: "INFO",
        requestId: req,
        message: "POST /auth/refresh status=200 responseLatencyMs=48",
      });
    }
  }

  writeLogsJson(dir, entries);
  writeFileSync(
    join(dir, "alarm-chart.svg"),
    buildSvgChart({
      title: "CloudWatch Alarm: SessionsTable-WriteThrottles-429-Spike",
      subtitle: "us-east-1 · 2026-12-11 09:14–09:18 UTC",
      metricName: "WriteThrottleEvents / API 429 %",
      thresholdLabel: "Alarm Threshold (50%)",
      thresholdY: 50,
      accentColor: "#f97316",
      statusLabel: "ALARM · THROTTLED",
      points: [
        { label: "09:14", y: 8 },
        { label: "09:14:30", y: 22 },
        { label: "09:15", y: 64 },
        { label: "09:15:30", y: 88 },
        { label: "09:16", y: 97 },
        { label: "09:16:30", y: 95 },
        { label: "09:17", y: 91 },
        { label: "09:17:30", y: 74 },
        { label: "09:18", y: 39 },
        { label: "09:18:30", y: 18 },
      ],
    }),
    "utf8",
  );

  const pm04 = findPm("PM-04");
  const pm12 = findPm("PM-12");
  const contextIndices = [34, 88, 89, 142, 187, 233, 276, 298];
  const parsedLogs: ParsedLogLine[] = contextIndices.map((ln) => toParsedLog(entries[ln - 1]!, ln));

  const result: IncidentResult = {
    schemaVersion: "2.0",
    incidentId: "inc_demo-auth-throttling-spike",
    status: "DIAGNOSED",
    createdAt: "2026-12-11T09:19:10.000Z",
    title: "Auth refresh 429/503 spike from SessionsTable hot partition throttling",
    summary:
      "Client build 4.2.0 triggered an un-jittered token-refresh retry storm targeting pk=SESSION#guest on DynamoDB SessionsTable. Single-partition write throttling propagated through AuthLambda retries and caused API-GW 429/503 responses.",
    confidence: 0.89,
    causalGraph: {
      rootCauseNodeId: "sessions-table",
      nodes: [
        {
          id: "sessions-table",
          label: "SessionsTable hot-partition WCU throttling",
          service: "SessionsTable",
          kind: "DATABASE",
          role: "ROOT_CAUSE",
          confidence: 0.91,
          summary: "Hot partition pk=SESSION#guest hit ProvisionedThroughputExceededException (412 throttles).",
          citationIds: ["c-dynamo-pte", "c-shard-throttle", "c-pm12"],
        },
        {
          id: "auth-lambda",
          label: "AuthLambda retry storm saturation",
          service: "AuthLambda",
          kind: "LAMBDA",
          role: "PROPAGATION",
          confidence: 0.88,
          summary: "Un-jittered client build 4.2.0 retries compounded PutItem ThrottlingException delays.",
          citationIds: ["c-burst", "c-lambda-throttle", "c-lambda-pool", "c-pm04"],
        },
        {
          id: "api-gw-auth",
          label: "API-GW 429 & 503 responses",
          service: "API-GW",
          kind: "API_GATEWAY",
          role: "SYMPTOM",
          confidence: 0.95,
          summary: "POST /auth/refresh emitted HTTP 429 and 503 responses during throttle window.",
          citationIds: ["c-429", "c-503"],
        },
      ],
      edges: [
        {
          id: "e-ddb-auth",
          source: "sessions-table",
          target: "auth-lambda",
          label: "PutItem throttles & retries",
          confidence: 0.9,
          citationIds: ["c-dynamo-pte", "c-lambda-throttle"],
        },
        {
          id: "e-auth-apigw",
          source: "auth-lambda",
          target: "api-gw-auth",
          label: "saturated auth concurrency",
          confidence: 0.92,
          citationIds: ["c-lambda-pool", "c-429", "c-503"],
        },
      ],
    },
    parsedLogs,
    retrievedPostmortems: [
      {
        id: pm12.id,
        title: pm12.title,
        excerpt: pm12.root_cause,
        rrfScore: Number(normalizedRrf([1, 1]).toFixed(4)),
        denseRank: 1,
        lexicalRank: 1,
      },
      {
        id: pm04.id,
        title: pm04.title,
        excerpt: pm04.root_cause,
        rrfScore: Number(normalizedRrf([2, 3]).toFixed(4)),
        denseRank: 2,
        lexicalRank: 3,
      },
    ],
    citations: [
      { id: "c-burst", sourceType: "LOG", lineNumber: 34, quote: "clientBuild=4.2.0 without backoff jitter" },
      { id: "c-dynamo-pte", sourceType: "LOG", lineNumber: 89, quote: "ProvisionedThroughputExceededException: The level of configured provisioned throughput" },
      { id: "c-shard-throttle", sourceType: "LOG", lineNumber: 142, quote: "WriteThrottleEvents exceeded threshold=50 observed=412" },
      { id: "c-lambda-throttle", sourceType: "LOG", lineNumber: 187, quote: "ThrottlingException: DynamoDB PutItem failed after 3 retries" },
      { id: "c-lambda-pool", sourceType: "LOG", lineNumber: 233, quote: "retry backoff saturated concurrency pool" },
      { id: "c-429", sourceType: "LOG", lineNumber: 276, quote: "POST /auth/refresh status=429 clientBuild=4.2.0" },
      { id: "c-503", sourceType: "LOG", lineNumber: 298, quote: "POST /auth/refresh status=503 service_unavailable_throttle" },
      { id: "c-pm12", sourceType: "POSTMORTEM", postmortemId: "PM-12", quote: "single partition key pk=SESSION#guest" },
      { id: "c-pm04", sourceType: "POSTMORTEM", postmortemId: "PM-04", quote: "without exponential backoff or jitter" },
    ],
    runbook: {
      title: "Mitigate SessionsTable hot-partition throttling",
      steps: [
        {
          order: 1,
          title: "Inspect SessionsTable billing mode and partition metrics",
          command: "aws dynamodb describe-table --table-name SessionsTable --query Table.BillingModeSummary",
          readOnly: true,
          verified: true,
          citationIds: ["c-dynamo-pte", "c-pm12"],
        },
        {
          order: 2,
          title: "Query WriteThrottleEvents on SessionsTable",
          command:
            "aws cloudwatch get-metric-statistics --namespace AWS/DynamoDB --metric-name WriteThrottleEvents --dimensions Name=TableName,Value=SessionsTable --start-time 2026-12-11T09:00:00Z --end-time 2026-12-11T09:30:00Z --period 60 --statistics Sum",
          readOnly: true,
          verified: true,
          citationIds: ["c-shard-throttle"],
        },
        {
          order: 3,
          title: "Switch SessionsTable to PAY_PER_REQUEST during burst remediation",
          command: "aws dynamodb update-table --table-name SessionsTable --billing-mode PAY_PER_REQUEST",
          readOnly: false,
          verified: true,
          citationIds: ["c-pm12"],
        },
      ],
    },
    rejectedClaims: [
      {
        id: "r-cognito-jwks",
        claim: "Cognito JWKS key rotation caused 401 token failures.",
        reason: "QUOTE_MISMATCH",
        detail: "Cited quote 'invalid kid header' does not appear in any parsed AuthLambda log line; observed statuses are 429 and 503.",
      },
      {
        id: "r-delete-table",
        claim: "Recreate SessionsTable via aws dynamodb delete-table && aws dynamodb create-table.",
        reason: "UNSAFE_COMMAND",
        detail: "Command chaining and destructive table deletion are prohibited by the runbook verifier.",
      },
    ],
    timings: [
      { stage: "VISION", durationMs: 1590 },
      { stage: "RAG", durationMs: 410 },
      { stage: "CONVERSE", durationMs: 3280 },
      { stage: "VERIFY", durationMs: 51 },
    ],
    usage: { inputTokens: 6910, outputTokens: 1345 },
    modelId: "us.amazon.nova-lite-v1:0",
  };

  IncidentResultSchema.parse(result);
  writeFileSync(join(dir, "result.json"), `${JSON.stringify(result, null, 2)}\n`, "utf8");
}

// -----------------------------------------------------------------------------
// DEMO 3: insufficient-evidence-abstention
// -----------------------------------------------------------------------------
{
  const dir = join(demosDir, "insufficient-evidence-abstention");
  mkdirSync(dir, { recursive: true });
  const baseMs = Date.parse("2026-12-12T03:40:00.000Z");
  const totalLines = 320;

  const special = new Map<number, RawLogEntry>([
    [
      74,
      {
        timestamp: "2026-12-12T03:41:08.120Z",
        service: "API-GW",
        level: "WARN",
        requestId: "req-rep-0074",
        message: "GET /reports/summary status=502 upstream_connection_reset_before_headers",
      },
    ],
    [
      158,
      {
        timestamp: "2026-12-12T03:42:14.492Z",
        service: "ReportingService",
        level: "WARN",
        requestId: "req-rep-0158",
        message: "Telemetry collector truncated 412 lines due to buffer limit",
      },
    ],
    [
      211,
      {
        timestamp: "2026-12-12T03:43:02.889Z",
        service: "API-GW",
        level: "WARN",
        requestId: "req-rep-0211",
        message: "GET /reports/summary status=502 upstream_connection_reset_before_headers",
      },
    ],
    [
      265,
      {
        timestamp: "2026-12-12T03:43:48.019Z",
        service: "ReportingService",
        level: "INFO",
        requestId: "req-rep-0265",
        message: "GET /healthz status=200 durationMs=4",
      },
    ],
  ]);

  const entries: RawLogEntry[] = [];
  for (let i = 1; i <= totalLines; i++) {
    const hit = special.get(i);
    if (hit) {
      entries.push(hit);
      continue;
    }
    const ts = isoAt(baseMs, i * 910);
    const req = `req-rep-${pad(i)}`;
    entries.push({
      timestamp: ts,
      service: i % 2 === 0 ? "ReportingService" : "API-GW",
      level: "INFO",
      requestId: req,
      message:
        i % 2 === 0
          ? `GET /healthz status=200 durationMs=${3 + (i % 7)}`
          : `GET /reports/status status=200 responseLatencyMs=${18 + (i % 15)}`,
    });
  }

  writeLogsJson(dir, entries);
  writeFileSync(
    join(dir, "alarm-chart.svg"),
    buildSvgChart({
      title: "CloudWatch Metric: ReportingService-CPUUtilization (Ambiguous Blip)",
      subtitle: "us-east-1 · 2026-12-12 03:40–03:45 UTC",
      metricName: "CPUUtilization %",
      thresholdLabel: "Alarm Threshold (80%)",
      thresholdY: 80,
      accentColor: "#eab308",
      statusLabel: "INSUFFICIENT DATA",
      points: [
        { label: "03:40", y: 19 },
        { label: "03:40:30", y: 21 },
        { label: "03:41", y: 62 },
        { label: "03:41:30", y: 26 },
        { label: "03:42", y: 22 },
        { label: "03:42:30", y: 20 },
        { label: "03:43", y: 54 },
        { label: "03:43:30", y: 23 },
        { label: "03:44", y: 20 },
        { label: "03:44:30", y: 18 },
      ],
    }),
    "utf8",
  );

  const pm29 = findPm("PM-29");
  const contextIndices = [74, 158, 211, 265];
  const parsedLogs: ParsedLogLine[] = contextIndices.map((ln) => toParsedLog(entries[ln - 1]!, ln));

  const result: IncidentResult = {
    schemaVersion: "2.0",
    incidentId: "inc_demo-insufficient-abstention",
    status: "INSUFFICIENT_EVIDENCE",
    createdAt: "2026-12-12T03:45:20.000Z",
    title: "Abstained: intermittent 502s on ReportingService with truncated telemetry",
    summary:
      "Two isolated API-GW 502 resets were observed on GET /reports/summary, but the ReportingService log collector truncated 412 downstream lines and the CPU chart stayed below the 80% alarm threshold. Verification abstained rather than fabricating a root cause or runbook.",
    confidence: 0.24,
    causalGraph: {
      rootCauseNodeId: null,
      nodes: [
        {
          id: "api-gw-reporting",
          label: "API-GW isolated 502 resets",
          service: "API-GW",
          kind: "API_GATEWAY",
          role: "SYMPTOM",
          confidence: 0.72,
          summary: "Two isolated upstream_connection_reset_before_headers errors observed.",
          citationIds: ["c-502-a", "c-502-b"],
        },
        {
          id: "reporting-service",
          label: "ReportingService (telemetry truncated)",
          service: "ReportingService",
          kind: "LAMBDA",
          role: "SYMPTOM",
          confidence: 0.3,
          summary: "Collector dropped 412 lines; remaining health checks show 200 OK.",
          citationIds: ["c-truncated", "c-healthz"],
        },
      ],
      edges: [],
    },
    parsedLogs,
    retrievedPostmortems: [
      {
        id: pm29.id,
        title: pm29.title,
        excerpt: pm29.root_cause,
        rrfScore: Number(normalizedRrf([8, 14]).toFixed(4)),
        denseRank: 8,
        lexicalRank: 14,
      },
    ],
    citations: [
      { id: "c-502-a", sourceType: "LOG", lineNumber: 74, quote: "status=502 upstream_connection_reset_before_headers" },
      { id: "c-truncated", sourceType: "LOG", lineNumber: 158, quote: "Telemetry collector truncated 412 lines due to buffer limit" },
      { id: "c-502-b", sourceType: "LOG", lineNumber: 211, quote: "GET /reports/summary status=502" },
      { id: "c-healthz", sourceType: "LOG", lineNumber: 265, quote: "GET /healthz status=200 durationMs=4" },
    ],
    runbook: null,
    rejectedClaims: [
      {
        id: "r-enospc",
        claim: "ReportingService failed due to ENOSPC on /tmp ephemeral storage.",
        reason: "NO_SUPPORTING_EVIDENCE",
        detail: "Historical PM-29 mentions ENOSPC, but zero ENOSPC or /tmp write errors exist in the uploaded logs.",
      },
      {
        id: "r-alb-keepalive",
        claim: "ALB idle timeout mismatch dropped keep-alive sockets.",
        reason: "UNKNOWN_SOURCE",
        detail: "Claim cited ALB target logs that were not part of the uploaded bundle.",
      },
      {
        id: "r-oom-guess",
        claim: "Worker process exited with Runtime.OutOfMemory at line 158.",
        reason: "QUOTE_MISMATCH",
        detail: "Line 158 reports collector buffer truncation, not an OOM signal.",
      },
    ],
    timings: [
      { stage: "VISION", durationMs: 1410 },
      { stage: "RAG", durationMs: 365 },
      { stage: "CONVERSE", durationMs: 2890 },
      { stage: "VERIFY", durationMs: 48 },
    ],
    usage: { inputTokens: 4820, outputTokens: 780 },
    modelId: "us.amazon.nova-lite-v1:0",
  };

  IncidentResultSchema.parse(result);
  writeFileSync(join(dir, "result.json"), `${JSON.stringify(result, null, 2)}\n`, "utf8");
}

console.log("Generated 3 demo incident bundles successfully.");
