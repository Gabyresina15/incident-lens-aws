import type { BedrockConfig, BedrockPort } from "@incidentlens/contracts";
import { AwsBedrockPort } from "../bedrock/aws-bedrock-port";
import { parseLlmProvider } from "./defaults";
import { GeminiPort } from "./gemini-port";

export type LlmPort = BedrockPort & { readonly config: BedrockConfig };

/** The live inference adapter selected by `LLM_PROVIDER`: `bedrock` (default) or `gemini`. */
export function createLlmPort(env: Record<string, string | undefined> = process.env): LlmPort {
  return parseLlmProvider(env.LLM_PROVIDER) === "gemini" ? new GeminiPort({ env }) : new AwsBedrockPort();
}
