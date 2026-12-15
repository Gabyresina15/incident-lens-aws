import { describe, expect, it } from "vitest";
import { EXAMPLES } from "../src/data/examples";

describe("examples", () => {
  it.each(EXAMPLES)("$id names its source and carries only redacted log lines", (example) => {
    expect(example.source.length).toBeGreaterThan(20);
    expect(example.logs.split("\n").length).toBeGreaterThan(3);
    expect(example.logs).not.toMatch(/arn:aws|(?<![\w-])\d{12}(?![\w-])|\b(\d{1,3}\.){3}\d{1,3}\b|AKIA[0-9A-Z]{16}/);
  });
});
