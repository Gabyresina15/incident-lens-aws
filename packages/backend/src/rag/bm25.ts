const STOPWORDS = new Set(
  "a an and are as at be by for from has in is it of on or that the this to was were with".split(" "),
);

export function tokenize(text: string): string[] {
  return (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter((t) => t.length > 1 && !STOPWORDS.has(t));
}

export interface Bm25Index {
  docCount: number;
  averageLength: number;
  lengths: number[];
  /** term -> (document position -> term frequency) */
  postings: Map<string, Map<number, number>>;
}

export function buildBm25(texts: string[]): Bm25Index {
  const postings = new Map<string, Map<number, number>>();
  const lengths = texts.map((text, doc) => {
    const tokens = tokenize(text);
    for (const token of tokens) {
      const docs = postings.get(token) ?? new Map<number, number>();
      docs.set(doc, (docs.get(doc) ?? 0) + 1);
      postings.set(token, docs);
    }
    return tokens.length;
  });
  const total = lengths.reduce((sum, n) => sum + n, 0);
  return { docCount: texts.length, averageLength: texts.length ? total / texts.length : 0, lengths, postings };
}

/** Okapi BM25 score per document position; documents without a matching term are absent. */
export function bm25Scores(index: Bm25Index, query: string, k1 = 1.5, b = 0.75): Map<number, number> {
  const scores = new Map<number, number>();
  for (const term of new Set(tokenize(query))) {
    const docs = index.postings.get(term);
    if (!docs) continue;
    const idf = Math.log(1 + (index.docCount - docs.size + 0.5) / (docs.size + 0.5));
    for (const [doc, tf] of docs) {
      const norm = 1 - b + b * ((index.lengths[doc] ?? 0) / (index.averageLength || 1));
      scores.set(doc, (scores.get(doc) ?? 0) + (idf * tf * (k1 + 1)) / (tf + k1 * norm));
    }
  }
  return scores;
}
