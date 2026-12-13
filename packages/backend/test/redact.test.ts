import { describe, expect, it } from "vitest";
import { redact } from "../src/logs/redact";

// Built at run time so that no scanner mistakes these samples for real keys.
const fake = (prefix: string, length: number) => prefix + "A1b2".repeat(20).slice(0, length);

describe("redaction", () => {
  it.each([
    ["AWS access key id", `key ${"AKIA" + "ABCDEFGHIJKLMNOP"} used`, "ABCDEFGHIJKLMNOP"],
    ["Google API key", `GET /v1?k=${fake("AIza", 35)}`, fake("AIza", 35)],
    ["bearer token", `Authorization: Bearer ${fake("t", 30)}`, fake("t", 30)],
    ["sk- key", `using ${fake("sk-", 32)}`, fake("sk-", 32)],
    ["JSON web token", `jwt ${fake("eyJ", 20)}.${fake("x", 20)}.${fake("y", 20)}`, fake("y", 20)],
    ["URI credentials", "connect postgres://admin:hunter2@db.internal:5432/orders", "hunter2"],
    ["password assignment", 'config {"password":"hunter2secret"}', "hunter2secret"],
    ["secret access key", `aws_secret_access_key=${fake("w", 40)}`, fake("w", 40)],
    ["e-mail address", "user jane.doe@example.com failed to log in", "jane.doe@example.com"],
  ])("removes a %s", (_name, text, secret) => {
    const out = redact(text);
    expect(out).not.toContain(secret);
    expect(out).toContain("[REDACTED]");
    expect(redact(out)).toBe(out);
  });

  it("keeps ordinary diagnostic text unchanged", () => {
    for (const text of [
      "ERROR checkout-api status=504 integration checkout-api timed out after 29000ms",
      "Bearer authentication failed for request 4f2a",
      "password authentication failed for user \"checkout\"",
      "token: expired while calling orders-db",
      "aws secretsmanager list-secrets",
    ]) {
      expect(redact(text)).toBe(text);
    }
  });

  it("keeps every line break, including across a multi-line private key", () => {
    const pem = ["-----BEGIN PRIVATE KEY-----", "MIIEvQIBADANBg", "kqhkiG9w0BAQEF", "-----END PRIVATE KEY-----"].join("\r\n");
    const text = `line one\r\n${pem}\nline six password=hunter2\n\nline eight`;
    const out = redact(text);
    expect(out.split(/\r?\n/)).toHaveLength(text.split(/\r?\n/).length);
    expect(out).not.toMatch(/MIIEvQ|kqhkiG|hunter2/);
    expect(out.split(/\r?\n/)[7]).toBe("line eight");
  });

  it("stays fast on hostile input", () => {
    const start = Date.now();
    for (const chunk of ["a.", "a@a.", "eyJ", "http://a", "password=", "Bearer a", "secret:"]) {
      redact(chunk.repeat(200_000 / chunk.length));
    }
    expect(Date.now() - start).toBeLessThan(5_000);
  });
});
