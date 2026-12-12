/** No imports on purpose: infra/ reads these too, so Lambda and CDK defaults cannot drift apart. */
export const LLM_PROVIDERS = ["bedrock", "gemini"] as const;
export type LlmProvider = (typeof LLM_PROVIDERS)[number];

export const GEMINI_DEFAULTS = {
  modelId: "gemini-3.5-flash-lite",
  embedModelId: "gemini-embedding-2",
} as const;

/** `LLM_PROVIDER`, defaulting to Bedrock. Anything else than the two known values is an error. */
export function parseLlmProvider(raw: string | undefined): LlmProvider {
  const value = raw?.trim().toLowerCase() || "bedrock";
  const provider = LLM_PROVIDERS.find((known) => known === value);
  if (!provider) throw new Error(`LLM_PROVIDER must be "bedrock" or "gemini", got "${raw}"`);
  return provider;
}
