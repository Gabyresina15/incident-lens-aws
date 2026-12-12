import { IncidentResultSchema } from "@incidentlens/contracts";
import { beforeAll, describe, expect, it } from "vitest";
import { type GoldenCase, loadGolden } from "../src/golden";
import { type CaseOutcome, computeMetrics, recallAtK, reciprocalRank, verbatimCitations } from "../src/metrics";
import { renderReport } from "../src/report";
import { runEval } from "../src/run";

describe("golden set", () => {
  const golden = loadGolden();

  it("has 30 unique cases covering every category", () => {
    expect(golden).toHaveLength(30);
    expect(new Set(golden.map((c) => c.id)).size).toBe(30);
    const count = (category: GoldenCase["category"]) => golden.filter((c) => c.category === category).length;
    expect(count("clear")).toBeGreaterThanOrEqual(5);
    expect(count("multi_hop")).toBeGreaterThanOrEqual(5);
    expect(count("noisy")).toBeGreaterThanOrEqual(5);
    expect(count("abstain")).toBeGreaterThanOrEqual(5);
  });

  it("is consistent: diagnosable cases name a root cause that appears in their logs", () => {
    for (const c of golden) {
      if (c.expected.status === "DIAGNOSED") {
        expect(c.expected.rootCauseService, c.id).toBeTruthy();
        expect(c.input.logs, c.id).toContain(c.expected.rootCauseService!);
        expect(c.expected.relevantPostmortems.length, c.id).toBeGreaterThan(0);
      } else {
        expect(c.expected.rootCauseService, c.id).toBeNull();
      }
    }
  });

  it("contains no personal data or secrets", () => {
    const text = JSON.stringify(golden);
    expect(text).not.toMatch(/[\w.+-]+@[\w-]+\.[a-z]{2,}/i);
    expect(text).not.toMatch(/\b(?:\d{1,3}\.){3}\d{1,3}\b/);
    expect(text).not.toMatch(/AKIA[0-9A-Z]{16}|password|secret|bearer /i);
  });
});

describe("metrics", () => {
  it("computes Recall@4 and reciprocal rank", () => {
    expect(recallAtK(["PM-9", "PM-2", "PM-3", "PM-4", "PM-1"], ["PM-1", "PM-2"])).toBe(0.5);
    expect(recallAtK(["PM-1"], ["PM-1"])).toBe(1);
    expect(reciprocalRank(["PM-9", "PM-2", "PM-1"], ["PM-1", "PM-2"])).toBe(0.5);
    expect(reciprocalRank(["PM-9"], ["PM-1"])).toBe(0);
  });

  const outcome = (expected: GoldenCase["expected"], got: { status: string; service?: string; quote?: string }, retrieved: string[] = []): CaseOutcome =>
    ({
      golden: { id: "x", category: "clear", input: { title: "t" }, expected },
      result: {
        status: got.status,
        causalGraph: { nodes: got.service ? [{ id: "n", service: got.service }] : [], rootCauseNodeId: got.service ? "n" : null },
        citations: got.quote ? [{ id: "c", sourceType: "LOG", lineNumber: 1, quote: got.quote }] : [],
        retrievedPostmortems: [],
      },
      retrievedIds: retrieved,
      rawLogs: "ERROR db connection refused",
      citationsProposed: 2,
      citationsRejected: 1,
    }) as unknown as CaseOutcome;

  const diagnosed = (service: string) => ({ status: "DIAGNOSED" as const, rootCauseService: service, relevantPostmortems: ["PM-1"] });
  const abstain = { status: "INSUFFICIENT_EVIDENCE" as const, rootCauseService: null, relevantPostmortems: [] };

  it("aggregates all five metrics", () => {
    const metrics = computeMetrics([
      outcome(diagnosed("db"), { status: "DIAGNOSED", service: "DB", quote: "connection refused" }, ["PM-1"]),
      outcome(diagnosed("db"), { status: "DIAGNOSED", service: "api", quote: "connection was refused" }, ["PM-2", "PM-1"]),
      outcome(diagnosed("db"), { status: "INSUFFICIENT_EVIDENCE" }, ["PM-2"]),
      outcome(abstain, { status: "INSUFFICIENT_EVIDENCE" }),
      outcome(abstain, { status: "DIAGNOSED", service: "db" }),
    ]);
    expect(metrics.recallAt4).toBeCloseTo(2 / 3);
    expect(metrics.mrr).toBeCloseTo(0.5);
    expect(metrics.rootCauseAccuracy).toBeCloseTo(1 / 3);
    expect(metrics.citationPrecision).toBe(0.5);
    expect(metrics.abstentionPrecision).toBe(0.5);
    expect(metrics.abstentionRecall).toBe(0.5);
    expect(metrics.abstentionF1).toBe(0.5);
    expect(metrics.draftCitationAcceptance).toBe(0.5);
  });

  it("does not divide by zero on an empty run", () => {
    expect(computeMetrics([])).toMatchObject({ cases: 0, recallAt4: 0, mrr: 0, rootCauseAccuracy: 0, abstentionF1: 0 });
  });
});

describe("mock eval run", () => {
  let outcomes: CaseOutcome[];
  beforeAll(async () => {
    outcomes = await runEval(loadGolden(), { mode: "mock" });
  });

  it("runs all 30 cases offline and every result satisfies the contract", () => {
    expect(outcomes).toHaveLength(30);
    for (const o of outcomes) expect(IncidentResultSchema.safeParse(o.result).success, o.golden.id).toBe(true);
  });

  it("never lets a non-verbatim citation into a result, although the mock drafts some", () => {
    for (const o of outcomes) {
      const { verbatim, total } = verbatimCitations(o);
      expect(verbatim, o.golden.id).toBe(total);
    }
    expect(outcomes.reduce((n, o) => n + o.citationsRejected, 0)).toBeGreaterThan(0);
  });

  it("meets the quality floor", () => {
    const metrics = computeMetrics(outcomes);
    expect(metrics.recallAt4).toBeGreaterThanOrEqual(0.9);
    expect(metrics.mrr).toBeGreaterThanOrEqual(0.8);
    expect(metrics.rootCauseAccuracy).toBeGreaterThanOrEqual(0.85);
    expect(metrics.citationPrecision).toBe(1);
    expect(metrics.abstentionF1).toBeGreaterThanOrEqual(0.8);
  });

  it("renders a reproducible report with the five metrics", async () => {
    const context = { mode: "mock" as const, modelId: "mock", embedModelId: "mock" };
    const report = renderReport(outcomes, computeMetrics(outcomes), context);
    for (const name of ["Recall@4", "MRR", "Root-cause accuracy", "Verbatim citation precision", "Abstention F1"]) {
      expect(report).toContain(`| ${name} |`);
    }
    const again = await runEval(loadGolden(), { mode: "mock" });
    expect(renderReport(again, computeMetrics(again), context)).toBe(report);
  });
});
