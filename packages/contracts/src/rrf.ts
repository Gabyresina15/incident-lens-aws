export const RRF_K = 60;

/**
 * Reciprocal Rank Fusion normalized to 0..1. Raw RRF scores are tiny (at most
 * retrievers / (k + 1), about 0.033 for two), so we divide by that maximum.
 * `ranks` has one 1-based rank per retriever, or null when it did not return the document.
 */
export function normalizedRrf(ranks: ReadonlyArray<number | null>, k = RRF_K): number {
  if (ranks.length === 0) return 0;
  const raw = ranks.reduce<number>((sum, rank) => sum + (rank === null ? 0 : 1 / (k + rank)), 0);
  return raw / (ranks.length / (k + 1));
}
