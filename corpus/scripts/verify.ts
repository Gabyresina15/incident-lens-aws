import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { IncidentResultSchema } from "@incidentlens/contracts";

const here = dirname(fileURLToPath(import.meta.url));
const corpusDir = join(here, "..");

const PostmortemSchema = z.strictObject({
  id: z.string().regex(/^PM-\d{2}$/),
  title: z.string().min(1),
  service: z.string().min(1),
  symptoms: z.array(z.string().min(1)).min(1),
  root_cause: z.string().min(1),
  runbook_cli: z
    .array(
      z
        .string()
        .regex(/^aws [a-z0-9-]+ [a-z0-9-]+/)
        .refine((c) => !/[;&`\n\r]|\$\(/.test(c), "command chaining/substitution not allowed"),
    )
    .min(1),
  tags: z.array(z.string().min(1)).min(1),
});

const LogEntrySchema = z.strictObject({
  timestamp: z.iso.datetime(),
  service: z.string().min(1),
  level: z.enum(["DEBUG", "INFO", "WARN", "ERROR", "FATAL"]),
  message: z.string().min(1),
  requestId: z.string().min(1),
});

const PII_RULES: Array<{ name: string; pattern: RegExp }> = [
  { name: "email address", pattern: /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/ },
  { name: "IPv4 address", pattern: /\b(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)\b/ },
  { name: "AWS access key ID", pattern: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/ },
  { name: "AWS 12-digit account ID", pattern: /(?<!\d)\d{12}(?!\d)/ },
  { name: "Bearer/API secret token", pattern: /\b(?:sk-[A-Za-z0-9]{16,}|ghp_[A-Za-z0-9]{20,}|xox[baprs]-[A-Za-z0-9-]{10,})\b/ },
  { name: "Private key block", pattern: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/ },
];

function assertZeroPii(label: string, text: string) {
  for (const rule of PII_RULES) {
    const match = text.match(rule.pattern);
    if (match) {
      throw new Error(`PII violation (${rule.name}) detected in ${label}: "${match[0]}"`);
    }
  }
}

// 1. Verify all 40 postmortems (PM-01 through PM-40)
const postmortemsPath = join(corpusDir, "postmortems", "postmortems.json");
const rawPostmortems = readFileSync(postmortemsPath, "utf8");
assertZeroPii("postmortems/postmortems.json", rawPostmortems);

const postmortems = z.array(PostmortemSchema).length(40).parse(JSON.parse(rawPostmortems));
const expectedIds = Array.from({ length: 40 }, (_, i) => `PM-${String(i + 1).padStart(2, "0")}`);
const actualIds = postmortems.map((p) => p.id);
for (const expected of expectedIds) {
  if (!actualIds.includes(expected)) {
    throw new Error(`Missing postmortem ${expected}`);
  }
}
console.log(`[OK] Verified ${postmortems.length} postmortems (PM-01..PM-40) with zero PII.`);

// 2. Verify all 3 demo incident bundles
const demoDirs = ["checkout-db-outage", "auth-throttling-spike", "insufficient-evidence-abstention"];
for (const slug of demoDirs) {
  const dir = join(corpusDir, "demos", slug);
  const logsPath = join(dir, "logs.json");
  const chartPath = join(dir, "alarm-chart.svg");
  const resultPath = join(dir, "result.json");

  if (!existsSync(logsPath) || !existsSync(chartPath) || !existsSync(resultPath)) {
    throw new Error(`Demo bundle "${slug}" is missing required files`);
  }

  const rawLogs = readFileSync(logsPath, "utf8");
  assertZeroPii(`demos/${slug}/logs.json`, rawLogs);
  const parsedLogEntries = z.array(LogEntrySchema).min(300).max(400).parse(JSON.parse(rawLogs));
  const lineCount = rawLogs.trimEnd().split("\n").length;
  if (lineCount < 300 || lineCount > 410) {
    throw new Error(`Demo "${slug}" logs.json lineCount=${lineCount} out of expected 300-400 range`);
  }

  const rawChart = readFileSync(chartPath, "utf8");
  assertZeroPii(`demos/${slug}/alarm-chart.svg`, rawChart);
  if (!rawChart.includes("<svg") || !rawChart.includes("</svg>")) {
    throw new Error(`Demo "${slug}" alarm-chart.svg is not a valid SVG`);
  }

  const rawResult = readFileSync(resultPath, "utf8");
  assertZeroPii(`demos/${slug}/result.json`, rawResult);
  const result = IncidentResultSchema.parse(JSON.parse(rawResult));

  // Verify every LOG parsedLog entry matches its exact 1-based line in logs.json
  for (const pl of result.parsedLogs) {
    const entry = parsedLogEntries[pl.lineNumber - 1];
    if (!entry) {
      throw new Error(`Demo "${slug}" parsedLogs references missing line ${pl.lineNumber}`);
    }
    if (!pl.raw.includes(entry.message)) {
      throw new Error(`Demo "${slug}" line ${pl.lineNumber} message mismatch`);
    }
  }

  console.log(
    `[OK] Verified demo "${slug}": ${parsedLogEntries.length} log entries (${lineCount} lines), alarm-chart.svg, status=${result.status}`,
  );
}
