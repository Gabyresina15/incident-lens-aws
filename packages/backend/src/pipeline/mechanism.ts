import { parseLogLine } from "../logs/parser";

/**
 * A status code, a timeout or a latency says that something went wrong, not why. A root cause
 * backed only by lines like that was guessed, typically from a similar postmortem.
 *
 * The test is deliberately one-sided: a line shows a mechanism when any word is left after
 * removing what only describes the symptom. It does not judge whether that word is the right cause.
 */

/** Part of the result cache key: bump it when this rule changes, or old diagnoses are served again. */
export const MECHANISM_RULE_VERSION = 3;

const words = (text: string) => new Set(text.split(/\s+/).filter(Boolean));

const SYMPTOM_WORDS = words(`
  http https status statuscode code response responses responded return returns returned returning reply
  request requests req api call calls integration upstream downstream client server internal
  error errors errored err exception fail fails failed failing failure fatal warn warning info debug
  timeout timeouts timedout etimedout timed timing time out after deadline task invocation
  latency duration took elapsed slow slowness slowly delay delayed ms sec secs second seconds minute minutes avg max min
  gateway bad service unavailable temporarily retry retries retrying attempt attempts
  a an and are as at be been being but by can could did do for from had has have in into is it its may no not
  of on or our that the their there this to was we were will with without
`);

/**
 * AWS refusals that give no reason. Whatever else the line names (operation, model, region) is what
 * was called, not why it was refused. A refusal that goes on to explain itself does not match.
 */
const REASONLESS_REFUSAL = /ValidationException:\s*Operation not allowed\b(?!\s*(?:because|due to|for|on|:|-|\())/i;

/**
 * A Lambda REPORT line is only measurements, unless it carries an error type or shows that the
 * function used all its memory.
 */
function isMeasurementReport(raw: string): boolean {
  if (!/\bREPORT RequestId:/.test(raw) || /\bError Type:/.test(raw)) return false;
  const memory = /Memory Size: (\d+) MB\s+Max Memory Used: (\d+) MB/.exec(raw);
  return !memory || Number(memory[2]) < Number(memory[1]);
}

/** Request, trace and correlation ids: letters in them are noise, not words. */
const IDENTIFIERS =
  /\b[\w-]*(?:request|trace|span|correlation)[-_ ]?id["']?\s*[:=]\s*["']?[\w:.-]+|\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b/gi;
const HTTP_METHOD = /\b(?:GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\b/g;
/** URLs and paths name what was called. */
const PATH = /\b[a-z]+:\/\/\S+|(?<![\w.])\/[\w./{}:?&=%-]*/gi;
/** Structured logs keep the cause outside the message as often as inside it. */
const CAUSE_KEY = /error|exception|reason|cause|detail/i;

const camelParts = (word: string) => word.split(/(?<=[a-z])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z])/);
const isSymptom = (word: string) =>
  SYMPTOM_WORDS.has(word.toLowerCase()) || camelParts(word).every((part) => SYMPTOM_WORDS.has(part.toLowerCase()));
/** An error name or code (`AccessDenied`, `ECONNREFUSED`) says more than the title that repeats it. */
const isErrorName = (word: string) => camelParts(word).length > 1 || /^[A-Z]{4,}$/.test(word);

function causeText(raw: string): string {
  const line = parseLogLine(1, raw);
  if (!raw.trim().startsWith("{")) return line.message;
  try {
    const extra = Object.entries(JSON.parse(raw) as Record<string, unknown>)
      .filter(([key]) => CAUSE_KEY.test(key))
      .map(([, value]) => (typeof value === "string" ? value : JSON.stringify(value)));
    return [line.message, ...extra].join(" ");
  } catch {
    return line.message;
  }
}

/**
 * Whether a log line says more than the reported symptom. `serviceNames` are the services seen in
 * the log (naming who failed is not saying why) and `title` is the symptom the user reported.
 */
export function showsMechanism(raw: string, title: string, serviceNames: Iterable<string> = []): boolean {
  if (REASONLESS_REFUSAL.test(raw) || isMeasurementReport(raw)) return false;
  let text = causeText(raw).replace(IDENTIFIERS, " ").replace(HTTP_METHOD, " ").replace(PATH, " ");
  for (const name of serviceNames) {
    if (name.length > 2) text = text.split(name).join(" ");
  }
  const reported = new Set(title.toLowerCase().match(/\p{L}+/gu) ?? []);
  return (text.match(/[\p{L}\p{N}]+/gu) ?? []).some(
    (word) =>
      word.length > 2 &&
      !/\p{N}/u.test(word) &&
      !isSymptom(word) &&
      (isErrorName(word) || !reported.has(word.toLowerCase())),
  );
}
