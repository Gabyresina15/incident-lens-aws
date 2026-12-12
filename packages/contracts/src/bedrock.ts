import { z } from "zod";

export const EMBED_DIMENSIONS = 512;

export const BEDROCK_DEFAULTS = {
  region: "us-east-1",
  modelId: "us.amazon.nova-lite-v1:0",
  embedModelId: "amazon.titan-embed-text-v2:0",
} as const;

export interface BedrockConfig {
  region: string;
  /** Foundation model ID or inference profile ID. */
  modelId: string;
  embedModelId: string;
  embedDimensions: typeof EMBED_DIMENSIONS;
}

type Env = Record<string, string | undefined>;

/** `process` is read through globalThis so browser bundles can import this package. */
const processEnv = (): Env => (globalThis as { process?: { env?: Env } }).process?.env ?? {};

export function loadBedrockConfig(env: Env = processEnv()): BedrockConfig {
  const config: BedrockConfig = {
    region: env.BEDROCK_REGION || BEDROCK_DEFAULTS.region,
    modelId: env.BEDROCK_MODEL_ID || BEDROCK_DEFAULTS.modelId,
    embedModelId: env.BEDROCK_EMBED_MODEL_ID || BEDROCK_DEFAULTS.embedModelId,
    embedDimensions: EMBED_DIMENSIONS,
  };
  if (config.modelId.startsWith("us.") && !config.region.startsWith("us-")) {
    throw new Error(`Inference profile ${config.modelId} requires a US region, got ${config.region}`);
  }
  return config;
}

export const ContentBlockSchema = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("text"), text: z.string().min(1) }),
  z.strictObject({
    type: z.literal("image"),
    format: z.enum(["png", "jpeg", "webp"]),
    bytes: z.instanceof(Uint8Array),
  }),
]);

export const ConverseInputSchema = z.strictObject({
  system: z.string().optional(),
  messages: z
    .array(
      z.strictObject({
        role: z.enum(["user", "assistant"]),
        content: z.array(ContentBlockSchema).min(1),
      }),
    )
    .min(1),
  /** Required on purpose: every call must state its output budget. */
  maxTokens: z.number().int().positive(),
  temperature: z.number().min(0).max(1).optional(),
});

export type ContentBlock = z.infer<typeof ContentBlockSchema>;
export type ConverseInput = z.infer<typeof ConverseInputSchema>;

export interface ConverseOutput {
  text: string;
  stopReason: "end_turn" | "max_tokens" | "other";
  usage: { inputTokens: number; outputTokens: number };
  modelId: string;
  latencyMs: number;
}

/**
 * Implementations take their model IDs and region from `loadBedrockConfig()`
 * and must validate inputs with `ConverseInputSchema`.
 */
export interface BedrockPort {
  converse(input: ConverseInput): Promise<ConverseOutput>;
  /** Returns a vector of EMBED_DIMENSIONS numbers. */
  embed(text: string): Promise<number[]>;
}
