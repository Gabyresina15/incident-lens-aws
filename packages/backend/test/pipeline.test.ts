import {
  cachePk,
  type ConverseInput,
  incidentPk,
  IncidentResultSchema,
  METRIC_NAMESPACE,
  MockBedrockPort,
  resultKey,
} from "@incidentlens/contracts";
import { beforeEach, describe, expect, it } from "vitest";
import { handler as diagnoseLambda } from "../src/handlers/diagnose";
import { handler as retrieveLambda } from "../src/handlers/retrieve";
import { handler as verifyLambda } from "../src/handlers/verify";
import { handler as visionLambda } from "../src/handlers/vision";
import { DiagnosisArtifactSchema, diagnosisKey, logsKey, RetrievalArtifactSchema, retrievalKey, VisionArtifactSchema, visionKey } from "../src/pipeline/artifacts";
import { runRetrieve } from "../src/pipeline/retrieve";
import { diagnoseHandler, retrieveHandler, runPipeline, verifyHandler, visionHandler } from "../src/pipeline/run";
import { runVision } from "../src/pipeline/vision";
import { clearIndexCache } from "../src/rag/index-loader";
import { getJson, getText, putJson } from "../src/runtime/store";
import { emfRecords, LOGS, makeDeps, SCREENSHOT_KEY, seedIncident, seedIndex, type TestDeps } from "./helpers";

const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]);

/** A BedrockPort whose Converse calls are recorded and can be made to fail. */
function recordingBedrock(respond: (input: ConverseInput) => string) {
  const calls: ConverseInput[] = [];
  const port = new MockBedrockPort({
    responder: (input) => {
      calls.push(input);
      return respond(input);
    },
  });
  return { port, calls };
}

beforeEach(() => clearIndexCache());

describe("handler modules", () => {
  it("export a Lambda handler under the names infra expects", () => {
    for (const handler of [visionLambda, retrieveLambda, diagnoseLambda, verifyLambda]) {
      expect(typeof handler).toBe("function");
    }
  });

  it("reject an event that is not a pipeline state", async () => {
    const deps = makeDeps();
    for (const make of [visionHandler, retrieveHandler, diagnoseHandler, verifyHandler]) {
      await expect(make(() => deps)({ incidentId: "nope" })).rejects.toThrow();
    }
  });
});

describe("vision stage", () => {
  it("falls back to log-only without a screenshot and makes no Bedrock call", async () => {
    const { port, calls } = recordingBedrock(() => "{}");
    const deps = makeDeps({ bedrock: port });
    const state = await seedIncident(deps, { title: "t", logs: LOGS });
    expect(await visionHandler(() => deps)(state)).toEqual(state);
    const artifact = VisionArtifactSchema.parse(await getJson(deps.store, visionKey(state)));
    expect(artifact).toMatchObject({ mode: "LOG_ONLY", hasLogs: true });
    expect(calls).toHaveLength(0);
    expect(await getText(deps.store, logsKey(state))).toBe(LOGS);
  });

  it("sends the screenshot to Converse with an explicit maxTokens and stores the findings", async () => {
    const { port, calls } = recordingBedrock(() =>
      JSON.stringify({ summary: "5xx spike", metrics: [{ name: "5xx", value: 412, unit: "count" }], anomalies: ["5xx spike"] }),
    );
    const deps = makeDeps({ bedrock: port });
    await deps.store.put(SCREENSHOT_KEY, PNG);
    const state = await seedIncident(deps, { title: "t", logs: LOGS, screenshotKey: SCREENSHOT_KEY });
    await visionHandler(() => deps)(state);
    const artifact = VisionArtifactSchema.parse(await getJson(deps.store, visionKey(state)));
    expect(artifact.mode).toBe("VISION");
    expect(artifact.findings?.metrics).toEqual([{ name: "5xx", value: 412, unit: "count" }]);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.maxTokens).toBeGreaterThan(0);
    expect(calls[0]!.messages[0]!.content[0]).toMatchObject({ type: "image", format: "png" });
    const [emf] = emfRecords(deps);
    expect(emf).toHaveProperty("VisionMs");
    expect(emf).toHaveProperty("Tokens");
  });

  it.each([
    ["Bedrock throws", () => { throw new Error("ThrottlingException"); }],
    ["the answer is not JSON", () => "I see a chart."],
  ])("falls back to log-only when %s", async (_name, respond) => {
    const { port } = recordingBedrock(respond);
    const deps = makeDeps({ bedrock: port });
    await deps.store.put(SCREENSHOT_KEY, PNG);
    const state = await seedIncident(deps, { title: "t", logs: LOGS, screenshotKey: SCREENSHOT_KEY });
    await expect(visionHandler(() => deps)(state)).resolves.toEqual(state);
    const artifact = VisionArtifactSchema.parse(await getJson(deps.store, visionKey(state)));
    expect(artifact.mode).toBe("LOG_ONLY");
    expect(artifact.reason).toBeTruthy();
  });

  it("falls back to log-only when the screenshot is missing or has an unsupported format", async () => {
    const deps = makeDeps();
    const missing = await seedIncident(deps, { title: "t", logs: LOGS, screenshotKey: SCREENSHOT_KEY }, "inc_test-0002");
    await visionHandler(() => deps)(missing);
    expect(VisionArtifactSchema.parse(await getJson(deps.store, visionKey(missing))).mode).toBe("LOG_ONLY");

    const gifKey = SCREENSHOT_KEY.replace(".png", ".gif");
    await deps.store.put(gifKey, new TextEncoder().encode("GIF89a-not-supported"));
    const gif = await seedIncident(deps, { title: "t", logs: LOGS, screenshotKey: gifKey }, "inc_test-0003");
    await visionHandler(() => deps)(gif);
    expect(VisionArtifactSchema.parse(await getJson(deps.store, visionKey(gif))).mode).toBe("LOG_ONLY");
  });

  it("recognises a screenshot by its bytes when the file name has no extension", async () => {
    const { port, calls } = recordingBedrock(() => JSON.stringify({ summary: "p99 spike", metrics: [], anomalies: [] }));
    const deps = makeDeps({ bedrock: port });
    const key = "uploads/00000000-0000-4000-8000-000000000000/dashboard_export_truncated";
    await deps.store.put(key, Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]));
    const state = await seedIncident(deps, { title: "t", screenshotKey: key }, "inc_test-0009");
    await visionHandler(() => deps)(state);
    expect(VisionArtifactSchema.parse(await getJson(deps.store, visionKey(state))).mode).toBe("VISION");
    expect(calls[0]!.messages[0]!.content[0]).toMatchObject({ type: "image", format: "jpeg" });
  });

  it("reads uploaded logs and fails clearly when they are gone", async () => {
    const deps = makeDeps();
    const key = "uploads/00000000-0000-4000-8000-000000000000/app.log";
    const state = await seedIncident(deps, { title: "t", logsKey: key });
    await expect(visionHandler(() => deps)(state)).rejects.toThrow(/not found/);
    await deps.store.put(key, LOGS);
    await visionHandler(() => deps)(state);
    expect(await getText(deps.store, logsKey(state))).toBe(LOGS);
  });
});

describe("retrieve stage", () => {
  async function ready(overrides = {}): Promise<{ deps: TestDeps; state: Awaited<ReturnType<typeof seedIncident>> }> {
    const deps = makeDeps(overrides);
    const state = await seedIncident(deps, { title: "Checkout requests timing out", logs: LOGS });
    await visionHandler(() => deps)(state);
    return { deps, state };
  }

  it("stores evidence with original line numbers, the bundle hash and the top postmortems", async () => {
    const { deps, state } = await ready();
    await seedIndex(deps);
    await retrieveHandler(() => deps)(state);
    const artifact = RetrievalArtifactSchema.parse(await getJson(deps.store, retrievalKey(state)));
    const original = LOGS.split("\n");
    for (const line of artifact.evidence) expect(line.raw).toBe(original[line.lineNumber - 1]);
    expect(artifact.totalLines).toBe(6);
    expect(artifact.logSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(artifact.retrieval).toBe("HYBRID");
    expect(artifact.retrieved).toHaveLength(4);
    expect(artifact.retrieved[0]!.id).toBe("PM-1");
    const emf = emfRecords(deps).at(-1)!;
    expect(emf.RrfScore).toBe(artifact.retrieved[0]!.rrfScore);
    expect(emf).toHaveProperty("RagMs");
  });

  it("loads the index once across invocations of a warm container", async () => {
    const { deps, state } = await ready();
    await seedIndex(deps);
    const handler = retrieveHandler(() => deps);
    await handler(state);
    await handler(state);
    await handler(state);
    expect(deps.store.reads.filter((key) => key === "runbooks-index.json")).toHaveLength(1);
  });

  it("reads the index again after a new ingest", async () => {
    const { deps, state } = await ready();
    await seedIndex(deps);
    const handler = retrieveHandler(() => deps);
    await handler(state);
    const index = (await getJson(deps.store, "runbooks-index.json")) as { documents: unknown[] };
    await putJson(deps.store, "runbooks-index.json", { ...index, documents: index.documents.slice(0, 2) });
    await handler(state);
    expect(RetrievalArtifactSchema.parse(await getJson(deps.store, retrievalKey(state))).retrieved).toHaveLength(2);
  });

  it("continues without postmortems when there is no index", async () => {
    const { deps, state } = await ready();
    await retrieveHandler(() => deps)(state);
    const artifact = RetrievalArtifactSchema.parse(await getJson(deps.store, retrievalKey(state)));
    expect(artifact).toMatchObject({ retrieval: "NONE", retrieved: [] });
  });

  it("uses lexical search only when the embedding call fails", async () => {
    const { deps, state } = await ready();
    await seedIndex(deps);
    deps.bedrock = Object.assign(Object.create(deps.bedrock), {
      embed: async () => {
        throw new Error("AccessDeniedException");
      },
    });
    await retrieveHandler(() => deps)(state);
    const artifact = RetrievalArtifactSchema.parse(await getJson(deps.store, retrievalKey(state)));
    expect(artifact.retrieval).toBe("LEXICAL_ONLY");
    expect(artifact.retrieved[0]!.id).toBe("PM-1");
  });

  it("searches unlevelled lines too, so a Spanish title alone does not come back empty", async () => {
    const deps = makeDeps();
    await seedIndex(deps);
    // Lexical only: with vectors every postmortem ranks, so the gap only shows without them.
    deps.bedrock = {
      converse: deps.bedrock.converse.bind(deps.bedrock),
      embed: async () => {
        throw new Error("quota");
      },
    };
    const logs = [
      "2026-11-03T10:15:00Z SessionsTable ProvisionedThroughputExceededException: DynamoDB write throttled",
      "2026-11-03T10:15:01Z AuthService request failed",
    ].join("\n");
    const state = await seedIncident(deps, { title: "Errores intermitentes en sesiones", logs });
    await runVision(deps, state);
    const artifact = await runRetrieve(deps, state);

    expect(artifact.evidence.every((line) => line.level === "UNKNOWN")).toBe(true);
    expect(artifact.retrieval).toBe("LEXICAL_ONLY");
    expect(artifact.retrieved[0]?.title).toMatch(/dynamodb/i);
    const events = deps.logged.map((line) => JSON.parse(line) as Record<string, unknown>).filter((e) => e.level);
    expect(events).toEqual([
      expect.objectContaining({ message: "query embedding failed; using lexical search only", incidentId: state.incidentId }),
      expect.objectContaining({ message: "retrieval finished", incidentId: state.incidentId, retrieval: "LEXICAL_ONLY" }),
    ]);
  });

  it("does not compare vectors from a different embedding model", async () => {
    const { deps, state } = await ready();
    await seedIndex(deps);
    deps.config = { ...deps.config, embedModelId: "amazon.titan-embed-text-v2:0" };
    await retrieveHandler(() => deps)(state);
    expect(RetrievalArtifactSchema.parse(await getJson(deps.store, retrievalKey(state))).retrieval).toBe("LEXICAL_ONLY");
  });
});

describe("diagnose stage", () => {
  it("calls Converse with an explicit maxTokens, the evidence and the postmortems", async () => {
    const { port, calls } = recordingBedrock(() => '{"status":"INSUFFICIENT_EVIDENCE"}');
    const deps = makeDeps({ bedrock: port, config: port.config });
    const state = await seedIncident(deps, { title: "Checkout requests timing out", logs: LOGS });
    await visionHandler(() => deps)(state);
    await retrieveHandler(() => deps)(state);
    await diagnoseHandler(() => deps)(state);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.maxTokens).toBeGreaterThan(0);
    const prompt = calls[0]!.messages.flatMap((m) => m.content).map((b) => (b.type === "text" ? b.text : "")).join("");
    expect(prompt).toContain("remaining connection slots are reserved");
    expect(calls[0]!.system).toMatch(/character by character/);
    const artifact = DiagnosisArtifactSchema.parse(await getJson(deps.store, diagnosisKey(state)));
    expect(artifact.text).toBe('{"status":"INSUFFICIENT_EVIDENCE"}');
    const emf = emfRecords(deps).at(-1)!;
    expect(emf).toHaveProperty("ConverseMs");
    expect(emf.Tokens).toBeGreaterThan(0);
  });
});

describe("truncated model output", () => {
  it("fails the run instead of reporting insufficient evidence", async () => {
    const base = recordingBedrock(() => '{"status":"DIAGNOSED","summary":"orders-');
    const port = Object.assign(Object.create(base.port) as typeof base.port, {
      converse: async (input: Parameters<typeof base.port.converse>[0]) => ({
        ...(await base.port.converse(input)),
        stopReason: "max_tokens" as const,
      }),
    });
    const deps = makeDeps({ bedrock: port, config: base.port.config });
    const state = await seedIncident(deps, { title: "Checkout requests timing out", logs: LOGS });
    await visionHandler(() => deps)(state);
    await retrieveHandler(() => deps)(state);
    await expect(diagnoseHandler(() => deps)(state)).rejects.toMatchObject({ name: "ModelOutputTruncatedError" });
    expect(base.calls[0]!.maxTokens).toBe(4_096);
  });
});

describe("secrets in evidence", () => {
  it("never reach the model, and line numbers do not move", async () => {
    const { port, calls } = recordingBedrock(() => '{"status":"INSUFFICIENT_EVIDENCE"}');
    const deps = makeDeps({ bedrock: port, config: port.config });
    const logs = `${LOGS}\n2026-11-03T10:15:05.000Z ERROR checkout-api connect postgres://app:hunter2@orders-db failed`;
    const state = await seedIncident(deps, { title: "t", description: "ask ops@example.com", logs });
    await runPipeline(deps, state);
    const sent = JSON.stringify(calls);
    expect(sent).not.toContain("hunter2");
    expect(sent).not.toContain("ops@example.com");
    const stored = new TextDecoder().decode(await deps.store.get(logsKey(state)));
    expect(stored.split("\n")).toHaveLength(logs.split("\n").length);
    expect(stored).not.toContain("hunter2");
  });
});

describe("whole pipeline with the mock", () => {
  it("diagnoses a multi-hop failure, verifies the citations and stores the result", async () => {
    const deps = makeDeps();
    await seedIndex(deps);
    const state = await seedIncident(deps, { title: "Checkout requests timing out", logs: LOGS });
    await deps.table.put({ pk: incidentPk(state.incidentId), state: "PROCESSING" });

    for (const stage of [visionHandler, retrieveHandler, diagnoseHandler, verifyHandler]) {
      expect(await stage(() => deps)(state)).toEqual(state);
    }
    const result = IncidentResultSchema.parse(await getJson(deps.store, resultKey(state.incidentId)));
    expect(result.status).toBe("DIAGNOSED");
    const root = result.causalGraph.nodes.find((n) => n.id === result.causalGraph.rootCauseNodeId);
    expect(root?.service).toBe("orders-db");
    const lines = LOGS.split("\n");
    for (const c of result.citations) {
      if (c.sourceType === "LOG") expect(lines[c.lineNumber - 1]).toContain(c.quote);
    }
    expect(result.timings.map((t) => t.stage)).toEqual(["VISION", "RAG", "CONVERSE", "VERIFY"]);
    expect((await deps.table.get(incidentPk(state.incidentId)))?.state).toBe("COMPLETED");
    expect((await deps.table.get(cachePk(state.cacheKey)))?.incidentId).toBe(state.incidentId);
    expect(emfRecords(deps).at(-1)).toHaveProperty("CitationsRejected");
  });

  it("carries the screenshot reading to the result, redacted, even when it abstains", async () => {
    const { port } = recordingBedrock((input) =>
      input.messages[0]!.content.some((block) => block.type === "image")
        ? JSON.stringify({ summary: "Pico de 5xx, password=hunter2-secret", metrics: [{ name: "5xx", value: 412 }], anomalies: ["pico"] })
        : "{}",
    );
    const deps = makeDeps({ bedrock: port });
    await seedIndex(deps);
    await deps.store.put(SCREENSHOT_KEY, PNG);
    const state = await seedIncident(deps, { title: "t", logs: LOGS, screenshotKey: SCREENSHOT_KEY });
    const result = IncidentResultSchema.parse(await runPipeline(deps, state));
    expect(result.status).toBe("INSUFFICIENT_EVIDENCE");
    expect(result.visionFindings?.metrics).toEqual([{ name: "5xx", value: 412 }]);
    expect(result.visionFindings?.summary).not.toContain("hunter2");
    expect(result.citations).toEqual([]);
  });

  it("leaves the screenshot reading out when there is no screenshot", async () => {
    const deps = makeDeps();
    await seedIndex(deps);
    const result = await runPipeline(deps, await seedIncident(deps, { title: "t", logs: LOGS }));
    expect(result).not.toHaveProperty("visionFindings");
  });

  it("is deterministic", async () => {
    const run = async () => {
      clearIndexCache();
      const deps = makeDeps();
      await seedIndex(deps);
      return runPipeline(deps, await seedIncident(deps, { title: "Checkout requests timing out", logs: LOGS }));
    };
    expect(await run()).toEqual(await run());
  });

  it("abstains on healthy logs and does not cache the abstention", async () => {
    const deps = makeDeps();
    await seedIndex(deps);
    const state = await seedIncident(deps, { title: "Slow?", logs: "2026-11-03T10:15:00.000Z INFO web ok\n2026-11-03T10:15:01.000Z INFO web ok" });
    const result = await runPipeline(deps, state);
    expect(result.status).toBe("INSUFFICIENT_EVIDENCE");
    expect(result.runbook).toBeNull();
    expect(await deps.table.get(cachePk(state.cacheKey))).toBeUndefined();
  });

  it("abstains when the model invents every citation", async () => {
    const invented = JSON.stringify({
      status: "DIAGNOSED",
      summary: "The database was deleted.",
      confidence: 0.99,
      causalGraph: {
        nodes: [{ id: "n1", label: "db deleted", service: "orders-db", kind: "DATABASE", role: "ROOT_CAUSE", confidence: 0.99, citationIds: ["c1", "c2"] }],
        edges: [],
        rootCauseNodeId: "n1",
      },
      citations: [
        { id: "c1", sourceType: "LOG", lineNumber: 2, quote: "DROP DATABASE orders executed by admin" },
        { id: "c2", sourceType: "LOG", lineNumber: 77, quote: "database orders no longer exists" },
      ],
      runbook: { title: "Restore", steps: [{ order: 1, title: "Restore", command: "aws rds restore-db-instance-from-db-snapshot --db-instance-identifier orders", readOnly: false, citationIds: ["c1"] }] },
    });
    const { port } = recordingBedrock(() => invented);
    const deps = makeDeps({ bedrock: port, config: port.config });
    const state = await seedIncident(deps, { title: "Checkout requests timing out", logs: LOGS });
    const result = await runPipeline(deps, state);
    expect(result.status).toBe("INSUFFICIENT_EVIDENCE");
    expect(result.citations).toEqual([]);
    expect(result.runbook).toBeNull();
    expect(result.rejectedClaims.length).toBeGreaterThanOrEqual(2);
    expect(emfRecords(deps).at(-1)).toMatchObject({ CitationsRejected: 2 });
  });

  it("refuses to verify against a log bundle that changed after retrieval", async () => {
    const deps = makeDeps();
    const state = await seedIncident(deps, { title: "t", logs: LOGS });
    for (const stage of [visionHandler, retrieveHandler, diagnoseHandler]) await stage(() => deps)(state);
    await deps.store.put(logsKey(state), `${LOGS}\nextra`);
    await expect(verifyHandler(() => deps)(state)).rejects.toThrow(/changed/);
  });
});

describe("EMF records", () => {
  it("are single-line JSON in CloudWatch Embedded Metric Format", async () => {
    const deps = makeDeps();
    await seedIndex(deps);
    await runPipeline(deps, await seedIncident(deps, { title: "Checkout requests timing out", logs: LOGS }));
    const records = emfRecords(deps);
    const seen = new Set<string>();
    for (const [i, line] of deps.logged.entries()) expect(line, `line ${i}`).not.toContain("\n");
    for (const record of records) {
      const aws = record._aws as { Timestamp: number; CloudWatchMetrics: Array<{ Namespace: string; Dimensions: string[][]; Metrics: Array<{ Name: string; Unit: string }> }> };
      expect(typeof aws.Timestamp).toBe("number");
      const [directive] = aws.CloudWatchMetrics;
      expect(directive!.Namespace).toBe(METRIC_NAMESPACE);
      for (const dimension of directive!.Dimensions.flat()) expect(typeof record[dimension]).toBe("string");
      for (const metric of directive!.Metrics) {
        expect(typeof record[metric.Name]).toBe("number");
        expect(Number.isFinite(record[metric.Name])).toBe(true);
        seen.add(metric.Name);
      }
    }
    expect([...seen].sort()).toEqual(["CitationsRejected", "ConverseMs", "RagMs", "RrfScore", "Tokens", "VisionMs"]);
  });
});
