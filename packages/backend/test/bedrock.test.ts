import { ConverseCommand, InvokeModelCommand } from "@aws-sdk/client-bedrock-runtime";
import { type BedrockConfig, EMBED_DIMENSIONS, MockBedrockPort } from "@incidentlens/contracts";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AwsBedrockPort, type BedrockClientLike } from "../src/bedrock/aws-bedrock-port";
import { EVIDENCE_CLOSE, EVIDENCE_OPEN, HeuristicMockBedrockPort, MOCK_EMBED_MODEL_ID } from "../src/bedrock/mock";

const config = (modelId: string): BedrockConfig => ({
  region: "us-east-1",
  modelId,
  embedModelId: "amazon.titan-embed-text-v2:0",
  embedDimensions: EMBED_DIMENSIONS,
});

function fakeClient(embedding: unknown = Array.from({ length: EMBED_DIMENSIONS }, () => 0.01)) {
  const commands: Array<ConverseCommand | InvokeModelCommand> = [];
  const client = {
    send: async (command: ConverseCommand | InvokeModelCommand) => {
      commands.push(command);
      if (command instanceof ConverseCommand) {
        return {
          output: { message: { role: "assistant", content: [{ text: '{"ok":' }, { text: "true}" }] } },
          stopReason: "end_turn",
          usage: { inputTokens: 120, outputTokens: 30, totalTokens: 150 },
          metrics: { latencyMs: 456 },
          $metadata: {},
        };
      }
      return { body: new TextEncoder().encode(JSON.stringify({ embedding })), contentType: "application/json", $metadata: {} };
    },
  } as unknown as BedrockClientLike;
  return { client, commands };
}

afterEach(() => vi.unstubAllEnvs());

describe("AwsBedrockPort", () => {
  it.each(["us.amazon.nova-pro-v1:0", "us.amazon.nova-lite-v1:0", "amazon.nova-lite-v1:0"])(
    "sends Converse to %s with an explicit maxTokens",
    async (modelId) => {
      const { client, commands } = fakeClient();
      const port = new AwsBedrockPort({ config: config(modelId), client });
      const out = await port.converse({
        system: "be brief",
        messages: [{ role: "user", content: [{ type: "text", text: "hello" }] }],
        maxTokens: 321,
        temperature: 0,
      });
      const { input } = commands[0] as ConverseCommand;
      expect(input.modelId).toBe(modelId);
      expect(input.inferenceConfig).toEqual({ maxTokens: 321, temperature: 0 });
      expect(input.system).toEqual([{ text: "be brief" }]);
      expect(out).toEqual({
        text: '{"ok":true}',
        stopReason: "end_turn",
        usage: { inputTokens: 120, outputTokens: 30 },
        modelId,
        latencyMs: 456,
      });
    },
  );

  it("refuses a Converse call without maxTokens before reaching AWS", async () => {
    const { client, commands } = fakeClient();
    const port = new AwsBedrockPort({ config: config("us.amazon.nova-lite-v1:0"), client });
    const messages = [{ role: "user" as const, content: [{ type: "text" as const, text: "hello" }] }];
    await expect(port.converse({ messages } as never)).rejects.toThrow();
    await expect(port.converse({ messages, maxTokens: 0 })).rejects.toThrow();
    expect(commands).toHaveLength(0);
  });

  it("sends images as bytes in a multimodal message", async () => {
    const { client, commands } = fakeClient();
    const port = new AwsBedrockPort({ config: config("us.amazon.nova-pro-v1:0"), client });
    const bytes = Uint8Array.from([1, 2, 3]);
    await port.converse({
      messages: [{ role: "user", content: [{ type: "image", format: "png", bytes }, { type: "text", text: "what is this" }] }],
      maxTokens: 100,
    });
    const { input } = commands[0] as ConverseCommand;
    expect(input.messages?.[0]?.content).toEqual([
      { image: { format: "png", source: { bytes } } },
      { text: "what is this" },
    ]);
  });

  it("asks Titan V2 for 512 normalized dimensions", async () => {
    const { client, commands } = fakeClient();
    const port = new AwsBedrockPort({ config: config("us.amazon.nova-lite-v1:0"), client });
    const vector = await port.embed("connection pool exhausted");
    expect(vector).toHaveLength(512);
    const { input } = commands[0] as InvokeModelCommand;
    expect(input.modelId).toBe("amazon.titan-embed-text-v2:0");
    expect(JSON.parse(input.body as string)).toEqual({
      inputText: "connection pool exhausted",
      dimensions: 512,
      normalize: true,
    });
  });

  it("rejects an embedding of the wrong size and empty text", async () => {
    const { client } = fakeClient([0.1, 0.2]);
    const port = new AwsBedrockPort({ config: config("us.amazon.nova-lite-v1:0"), client });
    await expect(port.embed("text")).rejects.toThrow(/512/);
    await expect(port.embed("  ")).rejects.toThrow();
  });

  it("takes region and model ids only from the environment", () => {
    for (const name of ["BEDROCK_REGION", "BEDROCK_MODEL_ID", "BEDROCK_EMBED_MODEL_ID"]) vi.stubEnv(name, "");
    expect(() => new AwsBedrockPort()).toThrow(/BEDROCK_REGION/);
    vi.stubEnv("BEDROCK_REGION", "us-west-2");
    expect(() => new AwsBedrockPort()).toThrow(/BEDROCK_MODEL_ID/);
    vi.stubEnv("BEDROCK_MODEL_ID", "us.amazon.nova-pro-v1:0");
    vi.stubEnv("BEDROCK_EMBED_MODEL_ID", "amazon.titan-embed-text-v2:0");
    expect(new AwsBedrockPort({ client: fakeClient().client }).config).toEqual({
      region: "us-west-2",
      modelId: "us.amazon.nova-pro-v1:0",
      embedModelId: "amazon.titan-embed-text-v2:0",
      embedDimensions: 512,
    });
  });
});

describe("mock Bedrock", () => {
  it("is a MockBedrockPort: deterministic, offline, 512-dimension unit vectors", async () => {
    const port = new HeuristicMockBedrockPort();
    expect(port).toBeInstanceOf(MockBedrockPort);
    expect(port.config.embedModelId).toBe(MOCK_EMBED_MODEL_ID);
    const [a, b, other] = await Promise.all([port.embed("disk full"), port.embed("disk full"), port.embed("tls expired")]);
    expect(a).toEqual(b);
    expect(a).not.toEqual(other);
    expect(a).toHaveLength(EMBED_DIMENSIONS);
    expect(Math.hypot(...a!)).toBeCloseTo(1);
  });

  it("requires maxTokens like the real port", async () => {
    const port = new HeuristicMockBedrockPort();
    await expect(port.converse({ messages: [{ role: "user", content: [{ type: "text", text: "x" }] }] } as never)).rejects.toThrow();
  });

  it("answers the diagnosis prompt from the evidence, the same way every time", async () => {
    const evidence = {
      logs: [
        { lineNumber: 3, level: "FATAL", service: "orders-db", message: "remaining connection slots are reserved" },
        { lineNumber: 5, level: "ERROR", service: "checkout-api", message: "could not acquire a connection to orders-db" },
      ],
      postmortems: [],
    };
    const ask = () =>
      new HeuristicMockBedrockPort().converse({
        messages: [{ role: "user", content: [{ type: "text", text: `${EVIDENCE_OPEN}${JSON.stringify(evidence)}${EVIDENCE_CLOSE}` }] }],
        maxTokens: 4000,
      });
    const first = await ask();
    expect(first).toEqual(await ask());
    const draft = JSON.parse(first.text) as { status: string; causalGraph: { rootCauseNodeId: string } };
    expect(draft.status).toBe("DIAGNOSED");
    expect(draft.causalGraph.rootCauseNodeId).toBe("n-ordersdb");
  });
});
