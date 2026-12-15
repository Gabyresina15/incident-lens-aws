import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { isReadOnlyCommand } from "../src/pipeline/command-policy";

const EXAMPLES = [
  "fixtures/sample-result.json",
  "corpus/demos/checkout-db-outage/result.json",
  "corpus/demos/auth-throttling-spike/result.json",
  "corpus/demos/insufficient-evidence-abstention/result.json",
];

describe("example data", () => {
  it.each(EXAMPLES)("only offers read-only commands: %s", (path) => {
    const example = JSON.parse(readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8"));
    for (const step of example.runbook?.steps ?? []) {
      expect(step.readOnly).toBe(true);
      expect(isReadOnlyCommand(step.command)).toBe(true);
    }
  });
});
