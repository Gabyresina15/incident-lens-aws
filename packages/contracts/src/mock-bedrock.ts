import {
  type BedrockConfig,
  type BedrockPort,
  type ConverseInput,
  ConverseInputSchema,
  type ConverseOutput,
  EMBED_DIMENSIONS,
  loadBedrockConfig,
} from "./bedrock";

export interface MockBedrockOptions {
  config?: BedrockConfig;
  /** Return canned model text for a given input. */
  responder?: (input: ConverseInput) => string;
}

/** FNV-1a, 32 bit. */
function hash(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

const estimateTokens = (chars: number) => Math.ceil(chars / 4);

/** Offline, deterministic BedrockPort: no network, no credentials, same input gives same output. */
export class MockBedrockPort implements BedrockPort {
  readonly config: BedrockConfig;
  readonly #responder: MockBedrockOptions["responder"];

  constructor(options: MockBedrockOptions = {}) {
    this.config = options.config ?? loadBedrockConfig();
    this.#responder = options.responder;
  }

  async converse(input: ConverseInput): Promise<ConverseOutput> {
    const parsed = ConverseInputSchema.parse(input);
    const fingerprint = JSON.stringify(parsed, (_k, v: unknown) =>
      v instanceof Uint8Array ? Array.from(v) : v,
    );
    const full = this.#responder?.(parsed) ?? `mock-response:${hash(fingerprint).toString(16)}`;
    const truncated = estimateTokens(full.length) > parsed.maxTokens;
    const text = truncated ? full.slice(0, parsed.maxTokens * 4) : full;
    const inputChars =
      (parsed.system?.length ?? 0) +
      parsed.messages
        .flatMap((m) => m.content)
        .reduce((n, block) => n + (block.type === "text" ? block.text.length : 4_000), 0);
    return {
      text,
      stopReason: truncated ? "max_tokens" : "end_turn",
      usage: { inputTokens: estimateTokens(inputChars), outputTokens: estimateTokens(text.length) },
      modelId: this.config.modelId,
      latencyMs: 0,
    };
  }

  /** Hashed bag of words, L2 normalized: texts sharing words get similar vectors. */
  async embed(text: string): Promise<number[]> {
    const tokens = text.toLowerCase().match(/[\p{L}\p{N}]+/gu);
    if (!tokens) throw new Error("embed() requires non-empty text");
    const vector = new Array<number>(EMBED_DIMENSIONS).fill(0);
    for (const token of tokens) {
      const h = hash(token);
      const i = h % EMBED_DIMENSIONS;
      vector[i] = (vector[i] ?? 0) + (h & 0x80000000 ? -1 : 1);
    }
    const norm = Math.hypot(...vector) || 1;
    return vector.map((v) => v / norm);
  }
}
