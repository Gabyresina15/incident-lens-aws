import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EMBED_DIMENSIONS, normalizedRrf, RUNBOOKS_INDEX_KEY } from "@incidentlens/contracts";
import { beforeEach, describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { HeuristicMockBedrockPort, MOCK_EMBED_MODEL_ID } from "../src/bedrock/mock";
import { bm25Scores, buildBm25, tokenize } from "../src/rag/bm25";
import { hybridSearch, toSearchable, TOP_K } from "../src/rag/hybrid";
import { clearIndexCache, loadIndex } from "../src/rag/index-loader";
import { type RunbooksIndex, RunbooksIndexSchema } from "../src/rag/index-schema";
import { buildIndex, readCorpus, SAMPLE_CORPUS_DIR } from "../src/rag/ingest";
import { putJson } from "../src/runtime/store";
import { makeDeps, seedIndex } from "./helpers";

const unit = (axis: number): number[] => Array.from({ length: EMBED_DIMENSIONS }, (_, i) => (i === axis ? 1 : 0));
const index = (docs: Array<[id: string, text: string, axis: number]>): RunbooksIndex => ({
  version: 1,
  embedModelId: "test",
  dimensions: 512,
  documents: docs.map(([id, text, axis]) => ({ id, title: id, text, vector: unit(axis) })),
});

beforeEach(() => clearIndexCache());

describe("BM25", () => {
  it("ranks the document that matches the rare term first", () => {
    const bm25 = buildBm25(["disk full on broker", "certificate expired on listener", "disk latency"]);
    const scores = bm25Scores(bm25, "certificate expired");
    expect([...scores.keys()]).toEqual([1]);
    expect(tokenize("ENOTFOUND stock-db.internal!")).toEqual(["enotfound", "stock", "db", "internal"]);
  });
});

describe("hybrid search (RRF)", () => {
  const searchable = toSearchable(
    index([
      ["PM-1", "database connection pool exhausted", 0],
      ["PM-2", "certificate expired", 1],
      ["PM-3", "disk full", 2],
    ]),
  );

  it("puts a document that wins both rankings first with a normalized score of 1", () => {
    const hits = hybridSearch(searchable, "certificate expired", unit(1));
    expect(hits[0]).toMatchObject({ id: "PM-2", denseRank: 1, lexicalRank: 1, rrfScore: 1 });
  });

  it("fuses ranks with the contract formula and orders by fused score", () => {
    // Dense prefers PM-3, lexical prefers PM-2.
    const hits = hybridSearch(searchable, "certificate expired", unit(2));
    const byId = new Map(hits.map((h) => [h.id, h]));
    expect(byId.get("PM-3")).toMatchObject({ denseRank: 1 });
    expect(byId.get("PM-3")!.lexicalRank).toBeUndefined();
    expect(byId.get("PM-3")!.rrfScore).toBeCloseTo(normalizedRrf([1, null]));
    expect(byId.get("PM-2")!.rrfScore).toBeCloseTo(normalizedRrf([byId.get("PM-2")!.denseRank!, 1]));
    expect(hits[0]!.id).toBe("PM-2");
    const scores = hits.map((h) => h.rrfScore);
    expect(scores).toEqual([...scores].sort((a, b) => b - a));
  });

  it("works with lexical ranking alone and returns at most 4 results", () => {
    const many = toSearchable(index(Array.from({ length: 9 }, (_, i) => [`PM-${i + 1}`, `timeout number${i}`, i])));
    const hits = hybridSearch(many, "timeout", null);
    expect(hits).toHaveLength(TOP_K);
    expect(hits.every((h) => h.denseRank === undefined && h.lexicalRank !== undefined)).toBe(true);
  });
});

describe("index loading", () => {
  it("reads the index from the store once per warm container", async () => {
    const deps = makeDeps();
    await seedIndex(deps);
    const first = await loadIndex(deps.store, RUNBOOKS_INDEX_KEY);
    const second = await loadIndex(deps.store, RUNBOOKS_INDEX_KEY);
    await Promise.all([loadIndex(deps.store, RUNBOOKS_INDEX_KEY), loadIndex(deps.store, RUNBOOKS_INDEX_KEY)]);
    expect(second).toBe(first);
    expect(deps.store.reads.filter((key) => key === RUNBOOKS_INDEX_KEY)).toHaveLength(1);
  });

  it("does not cache a missing or invalid index", async () => {
    const deps = makeDeps();
    expect(await loadIndex(deps.store, RUNBOOKS_INDEX_KEY)).toBeUndefined();
    await putJson(deps.store, RUNBOOKS_INDEX_KEY, { version: 1 });
    await expect(loadIndex(deps.store, RUNBOOKS_INDEX_KEY)).rejects.toThrow();
    await seedIndex(deps);
    expect((await loadIndex(deps.store, RUNBOOKS_INDEX_KEY))?.index.documents.length).toBeGreaterThan(0);
  });
});

describe("ingestion", () => {
  it("builds a valid index of 512-dimension vectors from the sample corpus", async () => {
    const deps = makeDeps();
    const corpus = readCorpus(SAMPLE_CORPUS_DIR);
    expect(corpus.map((d) => d.id)).toEqual(Array.from({ length: 12 }, (_, i) => `PM-${i + 1}`));
    const built = await buildIndex(corpus, deps.bedrock, deps.config.embedModelId);
    expect(RunbooksIndexSchema.parse(built).documents.every((d) => d.vector.length === EMBED_DIMENSIONS)).toBe(true);
  });

  it("reads json and jsonl corpora and rejects duplicate ids", () => {
    const dir = mkdtempSync(join(tmpdir(), "corpus-"));
    writeFileSync(join(dir, "a.json"), JSON.stringify({ id: "PM-20", title: "A", text: "alpha" }));
    writeFileSync(join(dir, "b.jsonl"), `${JSON.stringify({ id: "PM-3", title: "B", text: "beta" })}\n`);
    writeFileSync(join(dir, "notes.txt"), "ignored");
    expect(readCorpus(dir).map((d) => d.id)).toEqual(["PM-3", "PM-20"]);
    writeFileSync(join(dir, "c.json"), JSON.stringify({ id: "PM-3", title: "C", text: "gamma" }));
    expect(() => readCorpus(dir)).toThrow(/Duplicate/);
  });

  it("the ingest CLI writes runbooks-index.json offline with --mock", () => {
    const out = join(mkdtempSync(join(tmpdir(), "index-")), "runbooks-index.json");
    execFileSync(process.execPath, ["--import", "tsx", "src/rag/ingest-cli.ts", "--mock", "--out", out], {
      cwd: new URL("..", import.meta.url),
      env: { ...process.env, AWS_ACCESS_KEY_ID: "", AWS_SECRET_ACCESS_KEY: "" },
      stdio: "pipe",
    });
    expect(RunbooksIndexSchema.parse(JSON.parse(readFileSync(out, "utf8"))).documents).toHaveLength(40);
  }, 30_000);
});

describe("repository corpus", () => {
  it("ingests corpus/postmortems as-is, keeping the ids the demos cite", async () => {
    const corpus = readCorpus(fileURLToPath(new URL("../../../corpus", import.meta.url)));
    expect(corpus).toHaveLength(40);
    expect(corpus[0]!.id).toBe("PM-01");
    const pm19 = corpus.find((d) => d.id === "PM-19")!;
    expect(pm19.text).toContain("Root cause:");
    expect(pm19.text).toContain("aws ");
    const index = await buildIndex(corpus, new HeuristicMockBedrockPort(), MOCK_EMBED_MODEL_ID);
    expect(index.documents).toHaveLength(40);
  });
});
