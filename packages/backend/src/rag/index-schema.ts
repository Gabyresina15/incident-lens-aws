import { EMBED_DIMENSIONS } from "@incidentlens/contracts";
import { z } from "zod";

/** Must stay under this so the index loads fast and fits in warm Lambda memory. */
export const MAX_INDEX_BYTES = 3 * 1024 * 1024;
export const MAX_EXCERPT_CHARS = 4_000;

export const IndexDocumentSchema = z.strictObject({
  id: z.string().regex(/^PM-\d+$/),
  title: z.string().min(1),
  /** Returned verbatim as the retrieved excerpt, so citations are checked against it. */
  text: z.string().min(1).max(MAX_EXCERPT_CHARS),
  vector: z.array(z.number()).length(EMBED_DIMENSIONS),
});

/** Shape of `runbooks-index.json`. */
export const RunbooksIndexSchema = z.strictObject({
  version: z.literal(1),
  /** Model that produced the vectors; a query embedded with another model cannot be compared. */
  embedModelId: z.string().min(1),
  dimensions: z.literal(EMBED_DIMENSIONS),
  documents: z.array(IndexDocumentSchema),
});

export type IndexDocument = z.infer<typeof IndexDocumentSchema>;
export type RunbooksIndex = z.infer<typeof RunbooksIndexSchema>;
