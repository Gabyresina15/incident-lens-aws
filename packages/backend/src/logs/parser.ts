import { createHash } from "node:crypto";
import type { ParsedLogLine } from "@incidentlens/contracts";

type Level = ParsedLogLine["level"];

const LEVELS: Record<string, Level> = {
  TRACE: "DEBUG",
  DEBUG: "DEBUG",
  INFO: "INFO",
  INFORMATION: "INFO",
  NOTICE: "INFO",
  LOG: "INFO",
  WARN: "WARN",
  WARNING: "WARN",
  ERROR: "ERROR",
  ERR: "ERROR",
  SEVERE: "ERROR",
  FATAL: "FATAL",
  CRITICAL: "FATAL",
  CRIT: "FATAL",
  PANIC: "FATAL",
  EMERG: "FATAL",
};

export const MAX_FIELD_CHARS = 4_000;
const MAX_SERVICE_CHARS = 100;
const TIMESTAMP = /^\[?(\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:[.,]\d+)?(?:Z|[+-]\d{2}:?\d{2})?)\]?\s+/;
const LEVEL_TOKEN = new RegExp(`(?:^|\\s)\\[?(${Object.keys(LEVELS).join("|")})\\]?:?(?=\\s|$)`);
const LEVEL_KEY = /\blevel=["']?([A-Za-z]+)/;
const SERVICE_TOKEN = /^[A-Za-z][\w.\-/]*$/;

function toIso(value: unknown): string | undefined {
  if (typeof value !== "string" && typeof value !== "number") return undefined;
  let text = String(value);
  if (typeof value === "string") {
    text = text.replace(" ", "T").replace(",", ".");
    if (!/(Z|[+-]\d{2}:?\d{2})$/.test(text)) text += "Z";
  }
  const date = new Date(typeof value === "number" ? value : text);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

const toLevel = (value: unknown): Level =>
  (typeof value === "string" && LEVELS[value.toUpperCase()]) || "UNKNOWN";

const firstString = (record: Record<string, unknown>, keys: string[]): string | undefined => {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value) return value;
  }
  return undefined;
};

/** Service names after the level need a distinguishing shape, so "ERROR Task timed out" has no service. */
const looksLikeService = (token: string) =>
  SERVICE_TOKEN.test(token) && (/[-_./\d]/.test(token) || /[a-z][A-Z]/.test(token));

function build(lineNumber: number, raw: string, fields: Omit<ParsedLogLine, "lineNumber" | "raw">): ParsedLogLine {
  const line: ParsedLogLine = {
    lineNumber,
    raw: raw.slice(0, MAX_FIELD_CHARS),
    level: fields.level,
    message: (fields.message || raw.trim()).slice(0, MAX_FIELD_CHARS),
  };
  if (fields.timestamp) line.timestamp = fields.timestamp;
  if (fields.service) line.service = fields.service.slice(0, MAX_SERVICE_CHARS);
  return line;
}

function parseJsonLine(lineNumber: number, raw: string): ParsedLogLine | undefined {
  let record: unknown;
  try {
    record = JSON.parse(raw);
  } catch {
    return undefined;
  }
  if (typeof record !== "object" || record === null || Array.isArray(record)) return undefined;
  const r = record as Record<string, unknown>;
  return build(lineNumber, raw, {
    timestamp: toIso(r.timestamp ?? r["@timestamp"] ?? r.time ?? r.ts),
    level: toLevel(r.level ?? r.severity ?? r.lvl),
    service: firstString(r, ["service", "logger", "component", "app"]),
    message: firstString(r, ["message", "msg", "error"]) ?? "",
  });
}

/** Parses one line; `lineNumber` is its 1-based position in the original log. */
export function parseLogLine(lineNumber: number, raw: string): ParsedLogLine {
  const trimmed = raw.trim();
  if (trimmed.startsWith("{")) {
    const json = parseJsonLine(lineNumber, raw);
    if (json) return json;
  }
  let rest = trimmed;
  let timestamp: string | undefined;
  const ts = TIMESTAMP.exec(rest);
  if (ts) {
    timestamp = toIso(ts[1]);
    rest = rest.slice(ts[0].length);
  }

  const token = LEVEL_TOKEN.exec(rest.slice(0, 120));
  if (!token) {
    const keyed = LEVEL_KEY.exec(rest);
    return build(lineNumber, raw, { timestamp, level: toLevel(keyed?.[1]), message: rest });
  }
  const before = rest.slice(0, token.index).trim();
  let message = rest.slice(token.index + token[0].length).trim();
  let service = before.split(/\s+/)[0]?.replace(/[:[\]]/g, "") || undefined;
  if (!service) {
    const [first = "", ...others] = message.split(/\s+/);
    const candidate = first.replace(/:$/, "");
    if (others.length > 0 && looksLikeService(candidate)) {
      service = candidate;
      message = message.slice(first.length).trim();
    }
  }
  return build(lineNumber, raw, { timestamp, level: LEVELS[token[1]!]!, service, message });
}

export interface EvidenceLine extends ParsedLogLine {
  /** How many lines of the original log collapse into this one (same service, level and message shape). */
  occurrences: number;
}

export interface ParsedLogBundle {
  /** SHA-256 (hex) of the raw log bundle, byte for byte. */
  sha256: string;
  totalLines: number;
  /** Every non-empty line, in order. */
  lines: ParsedLogLine[];
  /** First occurrence of each distinct line. */
  deduped: EvidenceLine[];
}

export const sha256Hex = (data: string | Uint8Array): string => createHash("sha256").update(data).digest("hex");

/** The original log split into lines; index i holds line i + 1. */
export const splitLines = (raw: string): string[] => raw.split(/\r?\n/);

/** HTTP statuses and exit codes: the numbers that change what a line means. */
const STATUS_CODE =
  /(?:\b[a-z_]*status(?:[_ ]?code)?|\b[a-z_]*code|\bresponse|\bexit(?:ed with)?|\breturned|\bHTTP(?:\/\d(?:\.\d)?)?)["']?(?:\s*[:=]\s*|\s+)["']?(\d{1,3})(?!\d)|\b(?:GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s+\S+\s+(?:HTTP\/\d(?:\.\d)?["']?\s+)?(\d{3})(?!\d)/gi;

const statusCodes = (raw: string): string[] => [...raw.matchAll(STATUS_CODE)].map((m) => m[1] ?? m[2]!);

// Read from the raw line: in JSON logs the status is often a field outside the message.
const dedupKey = (line: ParsedLogLine) =>
  `${line.service ?? ""}|${line.level}|${line.message.replace(/\d+/g, "#")}|${statusCodes(line.raw).join(",")}`;

export function parseLogs(raw: string): ParsedLogBundle {
  const rawLines = splitLines(raw);
  const lines: ParsedLogLine[] = [];
  const first = new Map<string, EvidenceLine>();
  rawLines.forEach((text, i) => {
    if (!text.trim()) return;
    const line = parseLogLine(i + 1, text);
    lines.push(line);
    const key = dedupKey(line);
    const seen = first.get(key);
    if (seen) seen.occurrences += 1;
    else first.set(key, { ...line, occurrences: 1 });
  });
  return { sha256: sha256Hex(raw), totalLines: rawLines.length, lines, deduped: [...first.values()] };
}

const SEVERITY: Partial<Record<Level, number>> = { FATAL: 3, ERROR: 2, WARN: 1 };
const SUSPICIOUS = /error|exception|timeout|timed out|fail|denied|refused|unavailable|panic/i;

function severity(line: ParsedLogLine): number {
  const byLevel = SEVERITY[line.level];
  if (byLevel !== undefined) return byLevel;
  // Access logs often report failures at INFO.
  if (statusCodes(line.raw).some((code) => /^(429|5\d\d)$/.test(code))) return 1;
  return line.level === "UNKNOWN" && SUSPICIOUS.test(line.message) ? 1 : 0;
}

/**
 * The lines worth showing the model: the most severe distinct lines plus one line of context
 * on each side, in original order. Falls back to the head and tail of a log without problems.
 */
export function selectEvidence(bundle: ParsedLogBundle, maxLines = 120): EvidenceLine[] {
  const { deduped } = bundle;
  const severe = deduped
    .filter((line) => severity(line) > 0)
    .sort((a, b) => severity(b) - severity(a) || a.lineNumber - b.lineNumber)
    .slice(0, Math.ceil(maxLines * 0.75));

  const picked = new Map<number, EvidenceLine>(severe.map((line) => [line.lineNumber, line]));
  if (severe.length === 0) {
    const edge = Math.min(20, Math.floor(maxLines / 2));
    for (const line of [...deduped.slice(0, edge), ...deduped.slice(-edge)]) picked.set(line.lineNumber, line);
  } else {
    const position = new Map(bundle.lines.map((line, i) => [line.lineNumber, i]));
    for (const line of severe) {
      const at = position.get(line.lineNumber)!;
      for (const neighbour of [bundle.lines[at - 1], bundle.lines[at + 1]]) {
        if (picked.size >= maxLines) break;
        if (neighbour && !picked.has(neighbour.lineNumber)) {
          picked.set(neighbour.lineNumber, { ...neighbour, occurrences: 1 });
        }
      }
    }
  }
  return [...picked.values()].sort((a, b) => a.lineNumber - b.lineNumber);
}
