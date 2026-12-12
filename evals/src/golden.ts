import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { z } from "zod";

export const GOLDEN_PATH = fileURLToPath(new URL("../golden.jsonl", import.meta.url));

export const GoldenCaseSchema = z.strictObject({
  id: z.string().min(1),
  category: z.enum(["clear", "multi_hop", "noisy", "abstain"]),
  input: z.strictObject({ title: z.string().min(1), logs: z.string().optional() }),
  /** Attach a synthetic dashboard screenshot to the incident. */
  screenshot: z.boolean().optional(),
  expected: z.strictObject({
    status: z.enum(["DIAGNOSED", "INSUFFICIENT_EVIDENCE"]),
    rootCauseService: z.string().nullable(),
    /** Postmortem ids that retrieval should return for this incident. */
    relevantPostmortems: z.array(z.string().regex(/^PM-\d+$/)),
  }),
});
export type GoldenCase = z.infer<typeof GoldenCaseSchema>;

export function loadGolden(path = GOLDEN_PATH): GoldenCase[] {
  return readFileSync(path, "utf8")
    .split("\n")
    .filter((line) => line.trim())
    .map((line) => GoldenCaseSchema.parse(JSON.parse(line)));
}
