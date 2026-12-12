import { type BedrockConfig, loadBedrockConfig } from "@incidentlens/contracts";
import type { Node } from "constructs";
// Relative on purpose: a dependency-free file, so CDK and Lambda share one set of defaults.
import { GEMINI_DEFAULTS, parseLlmProvider } from "../../packages/backend/src/llm/defaults";

export interface GeminiStackConfig {
  modelId: string;
  embedModelId: string;
  /** Name of an existing Secrets Manager secret; the stack never creates it or sees its value. */
  secretName: string;
}

export interface StackConfig {
  bedrock: BedrockConfig;
  budgetAlertEmail?: string;
  /** Per function. `undefined` reserves nothing. */
  reservedConcurrency?: number;
  /** `false` serves the SPA from S3 website hosting, for accounts that cannot create distributions yet. */
  enableCloudFront: boolean;
  /** Set only with `LLM_PROVIDER=gemini`; otherwise inference is Bedrock. */
  gemini?: GeminiStackConfig;
}

/** Secrets Manager names; this also keeps wildcards out of the IAM resource. */
const SECRET_NAME = /^[A-Za-z0-9/_+=.@-]{1,512}$/;
/** Google API key prefixes: a key pasted as the secret *name* would end up in the template. */
const LOOKS_LIKE_API_KEY = /^(AIza|AQ\.)/;

function loadGeminiConfig(read: (key: string) => string | undefined): GeminiStackConfig {
  const secretName = read("GEMINI_SECRET_NAME");
  if (!secretName) {
    throw new Error("LLM_PROVIDER=gemini requires GEMINI_SECRET_NAME (the name of a Secrets Manager secret)");
  }
  if (LOOKS_LIKE_API_KEY.test(secretName)) {
    throw new Error("GEMINI_SECRET_NAME looks like an API key. Pass the secret's name, never its value.");
  }
  if (!SECRET_NAME.test(secretName) || secretName.startsWith("arn:")) {
    throw new Error("GEMINI_SECRET_NAME must be a Secrets Manager secret name (not an ARN)");
  }
  return {
    modelId: read("GEMINI_MODEL_ID") ?? GEMINI_DEFAULTS.modelId,
    embedModelId: read("GEMINI_EMBED_MODEL_ID") ?? GEMINI_DEFAULTS.embedModelId,
    secretName,
  };
}

const DEFAULT_RESERVED_CONCURRENCY = 5;

/** Precedence: CDK context (`-c KEY=value`), then environment, then defaults. */
export function loadStackConfig(node: Node, env: Record<string, string | undefined> = process.env): StackConfig {
  const read = (key: string): string | undefined =>
    (node.tryGetContext(key) as string | undefined)?.toString() || env[key] || undefined;

  const bedrock = loadBedrockConfig({
    BEDROCK_REGION: read("BEDROCK_REGION"),
    BEDROCK_MODEL_ID: read("BEDROCK_MODEL_ID"),
    BEDROCK_EMBED_MODEL_ID: read("BEDROCK_EMBED_MODEL_ID"),
  });

  const raw = read("RESERVED_CONCURRENCY");
  let reservedConcurrency: number | undefined = DEFAULT_RESERVED_CONCURRENCY;
  if (raw === "none") reservedConcurrency = undefined;
  else if (raw !== undefined) {
    reservedConcurrency = Number(raw);
    if (!Number.isInteger(reservedConcurrency) || reservedConcurrency < 1) {
      throw new Error(`RESERVED_CONCURRENCY must be a positive integer or "none", got ${raw}`);
    }
  }

  const cloudFront = read("ENABLE_CLOUDFRONT")?.toLowerCase() ?? "true";
  if (cloudFront !== "true" && cloudFront !== "false") {
    throw new Error(`ENABLE_CLOUDFRONT must be "true" or "false", got ${cloudFront}`);
  }

  return {
    bedrock,
    budgetAlertEmail: read("BUDGET_ALERT_EMAIL"),
    reservedConcurrency,
    enableCloudFront: cloudFront === "true",
    ...(parseLlmProvider(read("LLM_PROVIDER")) === "gemini" && { gemini: loadGeminiConfig(read) }),
  };
}
