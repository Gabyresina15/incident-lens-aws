import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { parseLogLine, parseLogs, selectEvidence } from "../src/logs/parser";
import { LOGS } from "./helpers";

describe("log parser", () => {
  it("keeps exact 1-based line numbers of the original bundle, blank lines included", () => {
    const bundle = parseLogs(LOGS);
    const original = LOGS.split("\n");
    expect(bundle.totalLines).toBe(6);
    expect(bundle.lines.map((l) => l.lineNumber)).toEqual([1, 2, 4, 5, 6]);
    for (const line of bundle.lines) expect(line.raw).toBe(original[line.lineNumber - 1]);
  });

  it("keeps line numbers with CRLF line endings", () => {
    const bundle = parseLogs("a ok\r\n\r\nERROR svc boom\r\n");
    expect(bundle.lines.map((l) => [l.lineNumber, l.raw])).toEqual([
      [1, "a ok"],
      [3, "ERROR svc boom"],
    ]);
  });

  it("hashes the raw bundle byte for byte", () => {
    expect(parseLogs(LOGS).sha256).toBe(createHash("sha256").update(LOGS).digest("hex"));
    expect(parseLogs(`${LOGS}\n`).sha256).not.toBe(parseLogs(LOGS).sha256);
  });

  it("parses plain, bracketed and JSON lines", () => {
    expect(parseLogLine(1, "2026-11-03T10:15:01.000Z FATAL orders-db out of slots")).toMatchObject({
      level: "FATAL",
      service: "orders-db",
      message: "out of slots",
    });
    expect(parseLogLine(2, "[2026-11-03T10:15:01.000Z] cart-api ERROR: boom")).toMatchObject({
      level: "ERROR",
      service: "cart-api",
      message: "boom",
    });
    expect(
      parseLogLine(3, JSON.stringify({ timestamp: "2026-11-03T10:15:01.000Z", level: "warn", service: "s", message: "m" })),
    ).toMatchObject({ lineNumber: 3, level: "WARN", service: "s", message: "m" });
    expect(parseLogLine(4, "just some text")).toMatchObject({ level: "UNKNOWN", message: "just some text" });
  });

  it("deduplicates repeated lines to their first occurrence and counts them", () => {
    const raw = [
      "2026-11-03T10:15:00.000Z ERROR svc request 17 failed after 300ms",
      "2026-11-03T10:15:01.000Z INFO svc ok",
      "2026-11-03T10:15:02.000Z ERROR svc request 18 failed after 950ms",
      "2026-11-03T10:15:03.000Z ERROR svc request 19 failed after 120ms",
    ].join("\n");
    const bundle = parseLogs(raw);
    expect(bundle.lines).toHaveLength(4);
    expect(bundle.deduped.map((l) => [l.lineNumber, l.occurrences])).toEqual([
      [1, 3],
      [2, 1],
    ]);
  });

  it("does not merge lines that differ in status code", () => {
    const access = (status: number) => `2026-11-03T10:15:00.000Z INFO api-gateway GET /checkout status=${status} 12ms`;
    const json = (statusCode: number) => JSON.stringify({ level: "INFO", service: "api", message: "request done", statusCode });
    const nginx = (status: number) => `10.0.0.1 "GET /pay HTTP/1.1" ${status} 512`;
    for (const line of [access, json, nginx]) {
      const bundle = parseLogs([line(200), line(200), line(504)].join("\n"));
      expect(bundle.deduped.map((l) => [l.lineNumber, l.occurrences])).toEqual([
        [1, 2],
        [3, 1],
      ]);
      // A 5xx at INFO level is still worth sending to the model.
      expect(selectEvidence(bundle, 1).map((l) => l.lineNumber)).toEqual([3]);
    }
  });

  it("is deterministic and selects severe lines within the budget, in original order", () => {
    const noisy = Array.from({ length: 400 }, (_, i) =>
      i % 50 === 7 ? `2026-11-03T10:00:00.000Z ERROR svc-${i} failure ${"x".repeat(i % 7)}` : `2026-11-03T10:00:00.000Z INFO web tick ${"y".repeat(i % 13)}`,
    ).join("\n");
    const evidence = selectEvidence(parseLogs(noisy), 20);
    expect(evidence).toEqual(selectEvidence(parseLogs(noisy), 20));
    expect(evidence.length).toBeLessThanOrEqual(20);
    expect(evidence.filter((l) => l.level === "ERROR")).toHaveLength(8);
    const numbers = evidence.map((l) => l.lineNumber);
    expect(numbers).toEqual([...numbers].sort((a, b) => a - b));
  });
});
