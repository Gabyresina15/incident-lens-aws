import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";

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
