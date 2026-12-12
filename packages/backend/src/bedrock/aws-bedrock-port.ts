import {
  BedrockRuntimeClient,
  type ContentBlock as SdkContentBlock,
  ConverseCommand,
  type ConverseCommandOutput,
  InvokeModelCommand,
  type InvokeModelCommandOutput,
} from "@aws-sdk/client-bedrock-runtime";
import {
  type BedrockConfig,
  type BedrockPort,
  type ConverseInput,
  ConverseInputSchema,
  type ConverseOutput,
} from "@incidentlens/contracts";
import { loadLiveBedrockConfig } from "../env";
import { traced } from "../observability/xray";

/** The part of BedrockRuntimeClient this adapter uses, so tests can pass a fake. */
export interface BedrockClientLike {
  send(command: ConverseCommand): Promise<ConverseCommandOutput>;
  send(command: InvokeModelCommand): Promise<InvokeModelCommandOutput>;
}

export interface AwsBedrockPortOptions {
  config?: BedrockConfig;
  client?: BedrockClientLike;
}

/** Titan Text Embeddings V2 accepts up to 50,000 characters. */
const MAX_EMBED_CHARS = 20_000;

const STOP_REASONS: Record<string, ConverseOutput["stopReason"]> = {
  end_turn: "end_turn",
  max_tokens: "max_tokens",
};

export class AwsBedrockPort implements BedrockPort {
  readonly config: BedrockConfig;
  readonly #client: BedrockClientLike;

  constructor(options: AwsBedrockPortOptions = {}) {
    this.config = options.config ?? loadLiveBedrockConfig();
    this.#client = options.client ?? new BedrockRuntimeClient({ region: this.config.region });
  }

  async converse(input: ConverseInput): Promise<ConverseOutput> {
    const parsed = ConverseInputSchema.parse(input);
    const command = new ConverseCommand({
      // A foundation model ID or an inference profile ID: Converse takes both here.
      modelId: this.config.modelId,
      system: parsed.system ? [{ text: parsed.system }] : undefined,
      messages: parsed.messages.map((message) => ({
        role: message.role,
        content: message.content.map(
          (block): SdkContentBlock =>
            block.type === "text"
              ? { text: block.text }
              : { image: { format: block.format, source: { bytes: block.bytes } } },
        ),
      })),
      inferenceConfig: { maxTokens: parsed.maxTokens, temperature: parsed.temperature },
    });
    const started = Date.now();
    const out = await traced("Bedrock.Converse", () => this.#client.send(command));
    const text = (out.output?.message?.content ?? []).map((block) => block.text ?? "").join("");
    return {
      text,
      stopReason: STOP_REASONS[out.stopReason ?? ""] ?? "other",
      usage: { inputTokens: out.usage?.inputTokens ?? 0, outputTokens: out.usage?.outputTokens ?? 0 },
      modelId: this.config.modelId,
      latencyMs: out.metrics?.latencyMs ?? Date.now() - started,
    };
  }

  async embed(text: string): Promise<number[]> {
    if (!text.trim()) throw new Error("embed() requires non-empty text");
    const command = new InvokeModelCommand({
      modelId: this.config.embedModelId,
      contentType: "application/json",
      accept: "application/json",
      body: JSON.stringify({
        inputText: text.slice(0, MAX_EMBED_CHARS),
        dimensions: this.config.embedDimensions,
        normalize: true,
      }),
    });
    const out = await traced("Bedrock.Embed", () => this.#client.send(command));
    const body = JSON.parse(new TextDecoder().decode(out.body)) as { embedding?: unknown };
    const { embedding } = body;
    if (
      !Array.isArray(embedding) ||
      embedding.length !== this.config.embedDimensions ||
      !embedding.every((v) => typeof v === "number")
    ) {
      throw new Error(`Embedding model did not return ${this.config.embedDimensions} numbers`);
    }
    return embedding as number[];
  }
}
