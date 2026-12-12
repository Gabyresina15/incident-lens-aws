import { normalizedRrf, type RetrievedPostmortem } from "@incidentlens/contracts";
import { type Bm25Index, bm25Scores, buildBm25 } from "./bm25";
import type { RunbooksIndex } from "./index-schema";

export const TOP_K = 4;

export interface SearchableIndex {
  index: RunbooksIndex;
  bm25: Bm25Index;
}

export const toSearchable = (index: RunbooksIndex): SearchableIndex => ({
  index,
  bm25: buildBm25(index.documents.map((doc) => `${doc.title}\n${doc.text}`)),
});

export function cosine(a: readonly number[], b: readonly number[]): number {
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    const x = a[i] ?? 0;
    const y = b[i] ?? 0;
    dot += x * y;
    normA += x * x;
    normB += y * y;
  }
  return normA && normB ? dot / Math.sqrt(normA * normB) : 0;
}

/** 1-based rank per document position, best score first; ties keep corpus order. */
function rank(scores: Array<[number, number]>): Map<number, number> {
  const sorted = [...scores].sort((a, b) => b[1] - a[1] || a[0] - b[0]);
  return new Map(sorted.map(([doc], i) => [doc, i + 1]));
}

/**
 * Dense (cosine) and lexical (BM25) rankings fused with Reciprocal Rank Fusion.
 * `queryVector` is null when the embedding is unavailable: the search is then lexical only.
 */
export function hybridSearch(
  searchable: SearchableIndex,
  query: string,
  queryVector: readonly number[] | null,
  topK = TOP_K,
): RetrievedPostmortem[] {
  const { documents } = searchable.index;
  const dense = queryVector
    ? rank(documents.map((doc, i) => [i, cosine(queryVector, doc.vector)]))
    : new Map<number, number>();
  const lexical = rank([...bm25Scores(searchable.bm25, query)]);

  return documents
    .map((doc, i) => {
      const denseRank = dense.get(i);
      const lexicalRank = lexical.get(i);
      const hit: RetrievedPostmortem = {
        id: doc.id,
        title: doc.title,
        excerpt: doc.text,
        rrfScore: normalizedRrf([denseRank ?? null, lexicalRank ?? null]),
      };
      if (denseRank) hit.denseRank = denseRank;
      if (lexicalRank) hit.lexicalRank = lexicalRank;
      return { hit, position: i };
    })
    .filter(({ hit }) => hit.rrfScore > 0)
    .sort((a, b) => b.hit.rrfScore - a.hit.rrfScore || a.position - b.position)
    .slice(0, topK)
    .map(({ hit }) => hit);
}
