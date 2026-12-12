import { readdirSync, readFileSync, statSync } from "node:fs";
import { basename, extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { BedrockPort } from "@incidentlens/contracts";
import {
  type IndexDocument,
  MAX_EXCERPT_CHARS,
  MAX_INDEX_BYTES,
  type RunbooksIndex,
  RunbooksIndexSchema,
} from "./index-schema";

export const SAMPLE_CORPUS_DIR = fileURLToPath(new URL("../../fixtures/corpus", import.meta.url));

export interface CorpusDocument {
  id: string;
  title: string;
  text: string;
}

const ID = /PM-?(\d+)/i;

const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];

/** Text of a record in the `corpus/postmortems` shape (symptoms, root_cause, runbook_cli, tags). */
function structuredText(r: Record<string, unknown>): string | undefined {
  if (typeof r.root_cause !== "string" || !r.root_cause.trim()) return undefined;
  const parts = [
    typeof r.service === "string" ? `Service: ${r.service}.` : "",
    strings(r.symptoms).length ? `Symptoms: ${strings(r.symptoms).join("; ")}.` : "",
    `Root cause: ${r.root_cause}`,
    strings(r.runbook_cli).length ? `Runbook: ${strings(r.runbook_cli).join(" ; ")}` : "",
    strings(r.tags).length ? `Tags: ${strings(r.tags).join(", ")}.` : "",
  ];
  return parts.filter(Boolean).join(" ");
}

const collapse = (text: string) => text.replace(/\s+/g, " ").trim();

function fromMarkdown(file: string, content: string): CorpusDocument | undefined {
  let body = content;
  const meta: Record<string, string> = {};
  const frontMatter = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/.exec(content);
  if (frontMatter) {
    body = content.slice(frontMatter[0].length);
    for (const line of frontMatter[1]!.split(/\r?\n/)) {
      const pair = /^([A-Za-z]+):\s*(.+)$/.exec(line);
      if (pair) meta[pair[1]!.toLowerCase()] = pair[2]!.replace(/^["']|["']$/g, "");
    }
  }
  const heading = /^#\s+(.+)$/m.exec(body);
  const number = ID.exec(meta.id ?? "")?.[1] ?? ID.exec(basename(file))?.[1];
  const title = meta.title ?? heading?.[1]?.trim();
  if (!number || !title) return undefined;
  const text = collapse(body.replace(/^#+\s+/gm, ""));
  return text ? { id: `PM-${number}`, title, text } : undefined;
}

function fromJson(value: unknown): CorpusDocument[] {
  const records = Array.isArray(value) ? value : [value];
  return records.flatMap((record): CorpusDocument[] => {
    if (typeof record !== "object" || record === null) return [];
    const r = record as Record<string, unknown>;
    const number = typeof r.id === "string" ? ID.exec(r.id)?.[1] : undefined;
    const text =
      [r.text, r.body, r.content, r.excerpt].find((v) => typeof v === "string" && v.trim()) ?? structuredText(r);
    if (!number || typeof r.title !== "string" || typeof text !== "string") return [];
    return [{ id: `PM-${number}`, title: r.title, text: collapse(text) }];
  });
}

function* walk(dir: string): Generator<string> {
  for (const name of readdirSync(dir).sort()) {
    if (name === "node_modules" || name.startsWith(".")) continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) yield* walk(path);
    else yield path;
  }
}

/** Reads postmortems from `.md`, `.json` and `.jsonl` files; anything else (or without a PM id) is skipped. */
export function readCorpus(dir: string): CorpusDocument[] {
  const documents = new Map<string, CorpusDocument>();
  for (const file of walk(dir)) {
    const ext = extname(file).toLowerCase();
    if (![".md", ".json", ".jsonl"].includes(ext)) continue;
    const content = readFileSync(file, "utf8");
    let found: CorpusDocument[] = [];
    try {
      if (ext === ".md") found = [fromMarkdown(file, content)].filter((d) => d !== undefined);
      else if (ext === ".json") found = fromJson(JSON.parse(content));
      else found = content.split(/\r?\n/).filter(Boolean).flatMap((line) => fromJson(JSON.parse(line)));
    } catch {
      found = [];
    }
    for (const doc of found) {
      if (documents.has(doc.id)) throw new Error(`Duplicate postmortem id ${doc.id} in ${file}`);
      documents.set(doc.id, doc);
    }
  }
  return [...documents.values()].sort((a, b) => Number(a.id.slice(3)) - Number(b.id.slice(3)));
}

/** Embeds every document and returns a validated index that fits the size limit. */
export async function buildIndex(
  corpus: CorpusDocument[],
  bedrock: BedrockPort,
  embedModelId: string,
): Promise<RunbooksIndex> {
  const documents: IndexDocument[] = [];
  for (const doc of corpus) {
    const text = doc.text.slice(0, MAX_EXCERPT_CHARS);
    const vector = await bedrock.embed(`${doc.title}\n${text}`);
    documents.push({ id: doc.id, title: doc.title, text, vector: vector.map((v) => Number(v.toFixed(5))) });
  }
  const index = RunbooksIndexSchema.parse({ version: 1, embedModelId, dimensions: 512, documents });
  const bytes = Buffer.byteLength(JSON.stringify(index));
  if (bytes >= MAX_INDEX_BYTES) {
    throw new Error(`Index is ${bytes} bytes; it must stay under ${MAX_INDEX_BYTES}. Reduce the corpus.`);
  }
  return index;
}
