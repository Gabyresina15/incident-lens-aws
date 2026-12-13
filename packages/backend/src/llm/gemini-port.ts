/**
 * BedrockPort over the Gemini REST API. The interface keeps its Bedrock name because it is the
 * pipeline's public contract; nothing here talks to Amazon Bedrock.
 */
import {
  type BedrockConfig,
  type BedrockPort,
  type ContentBlock,
  type ConverseInput,
  ConverseInputSchema,
  type ConverseOutput,
  EMBED_DIMENSIONS,
} from "@incidentlens/contracts";
import { logEvent } from "../observability/emf";
import { traced } from "../observability/xray";
import { GEMINI_DEFAULTS } from "./defaults";
import { createApiKeySource, type SecretsClientLike } from "./gemini-api-key";

const BASE_URL = "https://generativelanguage.googleapis.com/v1beta/models";
/** Stays within the input limit of gemini-embedding-001 (2,048 tokens), the smaller of the two models. */
const MAX_EMBED_CHARS = 8_000;
/** Models that think by default spend part of maxOutputTokens on it, so they get this much extra. */
const THINKING_HEADROOM_TOKENS = 1_024;
const RETRYABLE_STATUS = new Set([429, 500, 502, 503, 504]);
const MAX_ATTEMPTS = 6;

const STOP_REASONS: Record<string, ConverseOutput["stopReason"]> = {
  STOP: "end_turn",
  MAX_TOKENS: "max_tokens",
};

/** Time allowed per operation, retries included. */
export interface GeminiBudgets {
  converseMs: number;
  embedMs: number;
}

/** Inside Lambda the whole call must end before the function times out; local runs can wait out rate limits. */
const LAMBDA_BUDGETS: GeminiBudgets = { converseMs: 55_000, embedMs: 15_000 };
const LOCAL_BUDGETS: GeminiBudgets = { converseMs: 300_000, embedMs: 300_000 };

export interface GeminiPortOptions {
  env?: Record<string, string | undefined>;
  fetch?: typeof fetch;
  secrets?: SecretsClientLike;
  budgets?: GeminiBudgets;
  sleep?: (ms: number) => Promise<void>;
}

export class GeminiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "GeminiError";
  }
}

interface GenerateResponse {
  candidates?: Array<{
    content?: { parts?: Array<{ text?: string; thought?: boolean }> };
    finishReason?: string;
  }>;
  promptFeedback?: { blockReason?: string };
  usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number };
  modelVersion?: string;
}

interface ErrorBody {
  error?: { message?: string; details?: Array<{ retryDelay?: string; reason?: string }> };
}

const toPart = (block: ContentBlock) =>
  block.type === "text"
    ? { text: block.text }
    : { inlineData: { mimeType: `image/${block.format}`, data: Buffer.from(block.bytes).toString("base64") } };

/** Gemini 3+ ignores (and will reject) sampling parameters. */
const acceptsTemperature = (modelId: string) => /^gemini-[12]\./.test(modelId);
/** Flash-Lite already defaults to minimal thinking; the other Gemini 3+ models do not. */
const needsLowThinking = (modelId: string) => /^gemini-([3-9]|\d{2})/.test(modelId) && !modelId.includes("flash-lite");

const modelName = (raw: string | undefined, fallback: string) => raw?.trim().replace(/^models\//, "") || fallback;

/** Seconds the server asks to wait, from `Retry-After` or the error details. */
function retryAfterMs(response: Response, body: ErrorBody): number | undefined {
  const header = Number(response.headers.get("retry-after") ?? Number.NaN);
  if (Number.isFinite(header)) return header * 1000;
  const delay = body.error?.details?.find((d) => d.retryDelay)?.retryDelay;
  const seconds = delay ? Number.parseFloat(delay) : Number.NaN;
  return Number.isFinite(seconds) ? seconds * 1000 : undefined;
}

export class GeminiPort implements BedrockPort {
  readonly config: BedrockConfig;
  readonly #key: ReturnType<typeof createApiKeySource>;
  readonly #fetch: typeof fetch;
  readonly #budgets: GeminiBudgets;
  readonly #sleep: (ms: number) => Promise<void>;

  constructor(options: GeminiPortOptions = {}) {
    const env = options.env ?? process.env;
    this.config = {
      region: env.AWS_REGION || "global",
      modelId: modelName(env.GEMINI_MODEL_ID, GEMINI_DEFAULTS.modelId),
      embedModelId: modelName(env.GEMINI_EMBED_MODEL_ID, GEMINI_DEFAULTS.embedModelId),
      embedDimensions: EMBED_DIMENSIONS,
    };
    // Nothing is read here: Lambdas that only need the model IDs have no secret to read.
    this.#key = createApiKeySource(env, options.secrets);
    this.#fetch = options.fetch ?? fetch;
    this.#budgets = options.budgets ?? (env.AWS_LAMBDA_FUNCTION_NAME ? LAMBDA_BUDGETS : LOCAL_BUDGETS);
    this.#sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  }

  async converse(input: ConverseInput): Promise<ConverseOutput> {
    const parsed = ConverseInputSchema.parse(input);
    const { modelId } = this.config;
    const lowThinking = needsLowThinking(modelId);
    const request = {
      ...(parsed.system && { systemInstruction: { parts: [{ text: parsed.system }] } }),
      contents: parsed.messages.map((message) => ({
        role: message.role === "assistant" ? "model" : "user",
        parts: message.content.map(toPart),
      })),
      generationConfig: {
        // Both pipeline prompts ask for one JSON object.
        responseMimeType: "application/json",
        maxOutputTokens: parsed.maxTokens + (lowThinking ? THINKING_HEADROOM_TOKENS : 0),
        ...(parsed.temperature !== undefined && acceptsTemperature(modelId) && { temperature: parsed.temperature }),
        ...(lowThinking && { thinkingConfig: { thinkingLevel: "LOW" } }),
      },
    };

    const started = Date.now();
    const out = await traced("Gemini.GenerateContent", () =>
      this.#post<GenerateResponse>(modelId, "generateContent", request, this.#budgets.converseMs),
    );
    const candidate = out.candidates?.[0];
    if (!candidate) {
      throw new GeminiError(`Gemini returned no candidates (${out.promptFeedback?.blockReason ?? "no reason given"})`, 200);
    }
    // Google redirects retired model IDs to newer ones; make that visible.
    if (out.modelVersion && !out.modelVersion.startsWith(modelId)) {
      logEvent("WARN", "Gemini served another model", { requested: modelId, served: out.modelVersion });
    }
    const usage = out.usageMetadata ?? {};
    return {
      text: (candidate.content?.parts ?? []).map((part) => (part.thought ? "" : (part.text ?? ""))).join(""),
      stopReason: STOP_REASONS[candidate.finishReason ?? ""] ?? "other",
      // Thinking tokens are billed as output.
      usage: {
        inputTokens: usage.promptTokenCount ?? 0,
        outputTokens: (usage.candidatesTokenCount ?? 0) + (usage.thoughtsTokenCount ?? 0),
      },
      modelId,
      latencyMs: Date.now() - started,
    };
  }

  async embed(text: string): Promise<number[]> {
    if (!text.trim()) throw new Error("embed() requires non-empty text");
    const { embedModelId, embedDimensions } = this.config;
    const request = {
      model: `models/${embedModelId}`,
      content: { parts: [{ text: text.slice(0, MAX_EMBED_CHARS) }] },
      outputDimensionality: embedDimensions,
    };
    const out = await traced("Gemini.EmbedContent", () =>
      this.#post<{ embedding?: { values?: unknown } }>(embedModelId, "embedContent", request, this.#budgets.embedMs),
    );
    const values = out.embedding?.values;
    if (!Array.isArray(values) || values.length !== embedDimensions || !values.every((v) => Number.isFinite(v))) {
      throw new Error(`Embedding model did not return ${embedDimensions} numbers`);
    }
    // gemini-embedding-001 returns reduced dimensions unnormalized; for gemini-embedding-2 this changes nothing.
    const norm = Math.hypot(...(values as number[]));
    if (!norm) throw new Error("Embedding model returned a zero vector");
    return (values as number[]).map((v) => v / norm);
  }

  /** POSTs to `models/{model}:{method}`, retrying rate limits and server errors within the budget. */
  async #post<T>(model: string, method: string, request: unknown, budgetMs: number): Promise<T> {
    const apiKey = await this.#key.get();
    const redact = (message: string) => message.replaceAll(apiKey, "[redacted]").slice(0, 300);
    const body = JSON.stringify(request);
    // The key travels in a header, never in the URL.
    const url = `${BASE_URL}/${encodeURIComponent(model)}:${method}`;
    const deadline = Date.now() + budgetMs;

    for (let attempt = 1; ; attempt++) {
      let failure: GeminiError;
      let wait: number | undefined;
      try {
        const response = await this.#fetch(url, {
          method: "POST",
          headers: { "content-type": "application/json", "x-goog-api-key": apiKey },
          body,
          signal: AbortSignal.timeout(Math.max(1, deadline - Date.now())),
        });
        if (response.ok) return (await response.json()) as T;
        const error = (await response.json().catch(() => ({}))) as ErrorBody;
        const badKey =
          response.status === 401 ||
          response.status === 403 ||
          error.error?.details?.some((d) => d.reason === "API_KEY_INVALID");
        if (badKey) this.#key.invalidate();
        failure = new GeminiError(
          redact(`Gemini ${method} failed with HTTP ${response.status}: ${error.error?.message ?? "no message"}`),
          response.status,
        );
        if (!RETRYABLE_STATUS.has(response.status)) throw failure;
        wait = retryAfterMs(response, error);
      } catch (error) {
        if (error instanceof GeminiError) throw error;
        const reason = error instanceof Error ? error.message : String(error);
        failure = new GeminiError(redact(`Gemini ${method} request failed: ${reason}`), 0);
      }
      wait ??= 1_000 * 2 ** (attempt - 1);
      if (attempt >= MAX_ATTEMPTS || Date.now() + wait >= deadline) throw failure;
      await this.#sleep(wait);
    }
  }
}
