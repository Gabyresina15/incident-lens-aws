import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { IncidentResultSchema, normalizedRrf } from "../src/index";

const fixture: unknown = JSON.parse(
  readFileSync(new URL("../../../fixtures/sample-result.json", import.meta.url), "utf8"),
);
const load = () => IncidentResultSchema.parse(structuredClone(fixture));

describe("fixtures/sample-result.json", () => {
  it("is a valid IncidentResult", () => {
    expect(() => load()).not.toThrow();
  });

  it("tells the expected story", () => {
    const result = load();
    expect(result.status).toBe("DIAGNOSED");
    expect(result.causalGraph.rootCauseNodeId).toBe("payments-db");
    expect(result.rejectedClaims).toHaveLength(1);
    const pm = result.retrievedPostmortems[0]!;
    expect(pm.id).toBe("PM-19");
    expect(normalizedRrf([pm.denseRank!, pm.lexicalRank!])).toBeCloseTo(pm.rrfScore, 2);
  });
});

describe("IncidentResultSchema guards", () => {
  const rejects = (mutate: (r: ReturnType<typeof load>) => void) => {
    const result = load();
    mutate(result);
    expect(IncidentResultSchema.safeParse(result).success).toBe(false);
  };

  it("rejects a log quote that is not in the cited line", () =>
    rejects((r) => {
      r.citations[0]!.quote = "disk full";
    }));

  it("rejects a citation id that does not exist", () =>
    rejects((r) => {
      r.causalGraph.nodes[0]!.citationIds.push("c-invented");
    }));

  it("rejects DIAGNOSED without a root cause", () =>
    rejects((r) => {
      r.causalGraph.rootCauseNodeId = null;
    }));

  it("rejects a root cause under INSUFFICIENT_EVIDENCE", () =>
    rejects((r) => {
      r.status = "INSUFFICIENT_EVIDENCE";
    }));

  it("rejects chained runbook commands", () =>
    rejects((r) => {
      r.runbook!.steps[0]!.command += "; rm -rf /";
    }));
});
