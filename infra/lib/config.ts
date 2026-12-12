import { type BedrockConfig, loadBedrockConfig } from "@incidentlens/contracts";
import type { Node } from "constructs";

export interface StackConfig {
  bedrock: BedrockConfig;
  budgetAlertEmail?: string;
  /** Per function. `undefined` reserves nothing. */
  reservedConcurrency?: number;
  /** `false` serves the SPA from S3 website hosting, for accounts that cannot create distributions yet. */
  enableCloudFront: boolean;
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
  };
}
