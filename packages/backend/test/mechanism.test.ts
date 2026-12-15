import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { RetrievedPostmortem } from "@incidentlens/contracts";
import { describe, expect, it } from "vitest";
import { parseLogs } from "../src/logs/parser";
import { showsMechanism } from "../src/pipeline/mechanism";
import { verifyDraft } from "../src/pipeline/verify";
import { readCorpus } from "../src/rag/ingest";

interface GoldenCase {
  id: string;
  input: { title: string; logs?: string };
  expected: { status: string; rootCauseService: string | null };
}

const golden: GoldenCase[] = readFileSync(new URL("../../../evals/golden.jsonl", import.meta.url), "utf8")
  .split("\n")
  .filter((line) => line.trim())
  .map((line) => JSON.parse(line));

const corpus = readCorpus(fileURLToPath(new URL("../../../corpus", import.meta.url)));
const pm = corpus.find((d) => d.id === "PM-01")!;
const PM01: RetrievedPostmortem = { id: pm.id, title: pm.title, excerpt: pm.text, rrfScore: 0.9 };

describe("abstain-06: a 504 must not be diagnosed from a similar postmortem", () => {
  const { input } = golden.find((c) => c.id === "abstain-06")!;
  const logs = input.logs!;
  const lines = logs.split("\n");

  /** What the live model answered: PM-01's cause, with a single 504 as the log evidence. */
  function verify(quoteLines: number[]) {
    const citations = [
      ...quoteLines.map((n) => ({ id: `l${n}`, sourceType: "LOG", lineNumber: n, quote: lines[n - 1]!.slice(25) })),
      { id: "pm", sourceType: "POSTMORTEM", postmortemId: "PM-01", quote: PM01.excerpt.slice(0, 80) },
    ];
    const citationIds = citations.map((c) => c.id);
    return verifyDraft({
      incidentId: "inc_test-0001",
      input,
      rawLogs: logs,
      retrieved: [PM01],
      draftText: JSON.stringify({
        status: "DIAGNOSED",
        summary: "Lambda VPC cold starts exceed the API Gateway timeout.",
        confidence: 0.85,
        causalGraph: {
          rootCauseNodeId: "n1",
          nodes: [
            { id: "n1", label: "Lambda VPC cold start", service: "checkout-api", kind: "LAMBDA", role: "ROOT_CAUSE", confidence: 0.85, citationIds },
          ],
          edges: [],
        },
        citations,
        runbook: null,
      }),
      createdAt: "2026-11-03T12:00:00.000Z",
      modelId: "test-model",
      timings: [],
      usage: { inputTokens: 1, outputTokens: 1 },
    });
  }

  it.each([[[3]], [[3, 5, 7]]])("abstains when the log evidence is only 504 lines %j", (quoted) => {
    const { result, citationsRejected } = verify(quoted);
    expect(citationsRejected).toBe(0); // every quote is real: it is what they show that is not enough
    expect(result.status).toBe("INSUFFICIENT_EVIDENCE");
    expect(result.causalGraph.rootCauseNodeId).toBeNull();
    expect(result.summary).toContain("only symptoms");
  });
});

describe("showsMechanism", () => {
  it.each([
    "2026-11-03T12:01:03.369Z ERROR api-gateway POST /checkout status=504 integrationLatencyMs=29001",
    "2026-11-03T12:01:03.369Z ERROR checkout-api Task timed out after 29.00 seconds",
    "2026-11-03T12:01:03.369Z ERROR api-gateway POST /checkout status=504 integration checkout-api timed out after 29000ms",
    "ERROR checkout-api request failed: GatewayTimeout requestId=ab-cdef",
    '{"level":"ERROR","service":"api-gateway","message":"Internal server error","status":500}',
    "WARN catalog-service p99 latency 4200ms",
  ])("treats a symptom as no mechanism: %s", (line) => {
    expect(showsMechanism(line, "Gateway returning 504", ["api-gateway", "checkout-api", "catalog-service"])).toBe(false);
  });

  it.each([
    "ERROR image-resizer Runtime exited with error: signal: killed Runtime.OutOfMemory",
    "FATAL orders-db remaining connection slots are reserved for roles with the SUPERUSER attribute",
    "ERROR sessions-table ProvisionedThroughputExceededException: throttled write on partition",
    "ERROR report-generator AccessDenied: not authorized to perform s3:PutObject",
    '{"level":"ERROR","service":"api","message":"request failed","errorType":"OutOfMemory"}',
  ])("accepts a line that says why: %s", (line) => {
    expect(showsMechanism(line, "Requests failing", [])).toBe(true);
  });

  it("treats a refusal that gives no reason as a symptom, even when it names the call", () => {
    const line = "2026-12-12T17:26:05Z ERROR bedrock Converse ValidationException: Operation not allowed modelId= region=us-east-2";
    expect(showsMechanism(line, "Bedrock rejects requests", [])).toBe(false);
    expect(showsMechanism("ERROR api ValidationException: Operation not allowed because the key expired", "Uploads fail", [])).toBe(true);
  });

  it("treats a Lambda REPORT line as measurements unless it shows an error or exhausted memory", () => {
    const report = (used: number, rest = "") =>
      `REPORT RequestId: 5856701a-773f-4826-9c6f-a4f6b59a3ca7 Duration: 4851.53 ms Billed Duration: 5210 ms Memory Size: 512 MB Max Memory Used: ${used} MB Init Duration: 358.20 ms${rest}`;
    expect(showsMechanism(report(142), "Slow function", [])).toBe(false);
    expect(showsMechanism(report(512), "Slow function", [])).toBe(true);
    expect(showsMechanism(report(142, " Status: error Error Type: Runtime.OutOfMemory"), "Slow function", [])).toBe(true);
  });

  it("keeps an error name that the title repeats", () => {
    const line = "ERROR api AccessDenied";
    expect(showsMechanism(line, "AccessDenied on uploads", [])).toBe(true);
  });

  // Guards the 23 diagnosable eval cases against being turned into abstentions by the rule.
  it.each(golden.filter((c) => c.expected.status === "DIAGNOSED").map((c) => [c.id, c] as const))(
    "%s still has a line of its root cause service that the rule accepts",
    (_id, { input, expected }) => {
      const { lines } = parseLogs(input.logs!);
      const services = new Set(lines.flatMap((l) => l.service ?? []));
      const own = lines.filter((l) => l.service === expected.rootCauseService && ["WARN", "ERROR", "FATAL"].includes(l.level));
      expect(own.length).toBeGreaterThan(0);
      expect(own.filter((l) => !showsMechanism(l.raw, input.title, services)).map((l) => l.raw)).toEqual([]);
    },
  );
});
