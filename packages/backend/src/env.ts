import { type BedrockConfig, loadBedrockConfig } from "@incidentlens/contracts";

export function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing environment variable ${name}`);
  return value;
}

/** Non-negative integer from the environment, or `fallback` when unset or invalid. */
export function intEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === "") return fallback;
  const value = Number(raw);
  return Number.isInteger(value) && value >= 0 ? value : fallback;
}

/** Live Bedrock configuration: every value must come from the environment, no defaults. */
export function loadLiveBedrockConfig(): BedrockConfig {
  return loadBedrockConfig({
    BEDROCK_REGION: requireEnv("BEDROCK_REGION"),
    BEDROCK_MODEL_ID: requireEnv("BEDROCK_MODEL_ID"),
    BEDROCK_EMBED_MODEL_ID: requireEnv("BEDROCK_EMBED_MODEL_ID"),
  });
}
