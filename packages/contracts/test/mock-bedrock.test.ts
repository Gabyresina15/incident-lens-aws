import { describe, expect, it } from "vitest";
import {
  buildEmfRecord,
  type ConverseInput,
  EMBED_DIMENSIONS,
  loadBedrockConfig,
  MockBedrockPort,
} from "../src/index";

const config = loadBedrockConfig({});
const input: ConverseInput = {
  messages: [{ role: "user", content: [{ type: "text", text: "diagnose this" }] }],
  maxTokens: 100,
};

describe("loadBedrockConfig", () => {
  it("has defaults", () => {
    expect(config).toMatchObject({
      region: "us-east-1",
      embedModelId: "amazon.titan-embed-text-v2:0",
      embedDimensions: 512,
    });
  });

  it("reads inference profiles from env", () => {
    const c = loadBedrockConfig({ BEDROCK_REGION: "us-west-2", BEDROCK_MODEL_ID: "us.amazon.nova-pro-v1:0" });
    expect(c).toMatchObject({ region: "us-west-2", modelId: "us.amazon.nova-pro-v1:0" });
  });

  it("rejects a US profile outside the US", () => {
    expect(() => loadBedrockConfig({ BEDROCK_REGION: "eu-west-1" })).toThrow(/US region/);
  });
});

describe("MockBedrockPort", () => {
  const port = new MockBedrockPort({ config });

  it("is deterministic, including images", async () => {
    const withImage: ConverseInput = {
      ...input,
      messages: [
        { role: "user", content: [{ type: "image", format: "png", bytes: new Uint8Array([1, 2, 3]) }] },
      ],
    };
    expect(await port.converse(input)).toEqual(await port.converse(input));
    expect(await port.converse(withImage)).toEqual(await port.converse(withImage));
    expect((await port.converse(withImage)).text).not.toBe((await port.converse(input)).text);
  });

  it("requires maxTokens at runtime too", async () => {
    const { maxTokens: _omitted, ...missing } = input;
    await expect(port.converse(missing as ConverseInput)).rejects.toThrow();
  });

  it("honours maxTokens", async () => {
    const long = new MockBedrockPort({ config, responder: () => "x".repeat(1_000) });
    const out = await long.converse({ ...input, maxTokens: 10 });
    expect(out.stopReason).toBe("max_tokens");
    expect(out.usage.outputTokens).toBeLessThanOrEqual(10);
  });

  it("embeds into 512 normalized dimensions with meaningful similarity", async () => {
    const [a, b, c] = await Promise.all(
      ["database connection timeout", "connection timeout on database", "image upload form"].map((t) =>
        port.embed(t),
      ),
    );
    const dot = (x: number[], y: number[]) => x.reduce((s, v, i) => s + v * y[i]!, 0);
    expect(a).toHaveLength(EMBED_DIMENSIONS);
    expect(dot(a!, a!)).toBeCloseTo(1);
    expect(dot(a!, b!)).toBeGreaterThan(dot(a!, c!));
    expect(await port.embed("database connection timeout")).toEqual(a);
  });
});

describe("buildEmfRecord", () => {
  it("declares each metric under the dashboard dimension", () => {
    const record = buildEmfRecord({ VisionMs: 12 }, 0);
    expect(record._aws.CloudWatchMetrics[0]).toMatchObject({
      Namespace: "IncidentLens",
      Dimensions: [["Service"]],
      Metrics: [{ Name: "VisionMs", Unit: "Milliseconds" }],
    });
    expect(record).toMatchObject({ Service: "pipeline", VisionMs: 12 });
  });
});
