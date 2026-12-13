import { GetSecretValueCommand } from "@aws-sdk/client-secrets-manager";
import { EMBED_DIMENSIONS } from "@incidentlens/contracts";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AwsBedrockPort } from "../src/bedrock/aws-bedrock-port";
import { createLlmPort } from "../src/llm/factory";
import type { SecretsClientLike } from "../src/llm/gemini-api-key";
import { GeminiError, GeminiPort, type GeminiPortOptions } from "../src/llm/gemini-port";
import { setTracer } from "../src/observability/xray";

const KEY = "test-key-not-real";

type Reply = { status?: number; body?: unknown; headers?: Record<string, string> } | Error;

/** Answers in order; the last reply repeats. */
function fakeFetch(...replies: Reply[]) {
  const calls: Array<{ url: string; headers: Record<string, string>; body: any }> = [];
  const fetch = (async (url: string, init: RequestInit) => {
    calls.push({ url, headers: init.headers as Record<string, string>, body: JSON.parse(init.body as string) });
    const reply = replies[Math.min(calls.length - 1, replies.length - 1)]!;
    if (reply instanceof Error) throw reply;
    return new Response(JSON.stringify(reply.body ?? {}), { status: reply.status ?? 200, headers: reply.headers });
  }) as unknown as typeof globalThis.fetch;
  return { fetch, calls };
}

function fakeSecrets(...values: Array<string | undefined | Error>) {
  const reads: string[] = [];
  const client = {
    send: async (command: GetSecretValueCommand) => {
      reads.push(command.input.SecretId!);
      const value = values[Math.min(reads.length - 1, values.length - 1)];
      if (value instanceof Error) throw value;
      return { SecretString: value, $metadata: {} };
    },
  } as unknown as SecretsClientLike;
  return { client, reads };
}

const answer = (text: string, extra: Record<string, unknown> = {}) => ({
  body: {
    candidates: [{ content: { parts: [{ text }] }, finishReason: "STOP" }],
    usageMetadata: { promptTokenCount: 120, candidatesTokenCount: 30 },
    ...extra,
  },
});

const hello = { messages: [{ role: "user" as const, content: [{ type: "text" as const, text: "hi" }] }], maxTokens: 321 };

function port(options: GeminiPortOptions & { env?: Record<string, string> } = {}) {
  const sleeps: number[] = [];
  const instance = new GeminiPort({
    sleep: async (ms) => void sleeps.push(ms),
    ...options,
    env: { GEMINI_API_KEY: KEY, ...options.env },
  });
  return { instance, sleeps };
}

afterEach(() => {
  setTracer(undefined);
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("GeminiPort.converse", () => {
  it("maps the request: header key, system instruction, roles, images and output budget", async () => {
    const { fetch, calls } = fakeFetch(answer("ok"));
    const image = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
    const out = await port({ fetch }).instance.converse({
      system: "be brief",
      messages: [
        {
          role: "user",
          content: [
            { type: "image", format: "png", bytes: image },
            { type: "text", text: "what is this?" },
          ],
        },
        { role: "assistant", content: [{ type: "text", text: "a chart" }] },
      ],
      maxTokens: 800,
      temperature: 0,
    });

    const [call] = calls;
    expect(call!.url).toBe(
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent",
    );
    expect(call!.url).not.toContain(KEY);
    expect(call!.headers["x-goog-api-key"]).toBe(KEY);
    expect(call!.body).toEqual({
      systemInstruction: { parts: [{ text: "be brief" }] },
      contents: [
        {
          role: "user",
          parts: [
            { inlineData: { mimeType: "image/png", data: Buffer.from(image).toString("base64") } },
            { text: "what is this?" },
          ],
        },
        { role: "model", parts: [{ text: "a chart" }] },
      ],
      generationConfig: { responseMimeType: "application/json", maxOutputTokens: 800 },
    });
    expect(out).toMatchObject({
      text: "ok",
      stopReason: "end_turn",
      usage: { inputTokens: 120, outputTokens: 30 },
      modelId: "gemini-3.5-flash-lite",
    });
  });

  it.each(["jpeg", "webp"] as const)("sends %s images with their mime type", async (format) => {
    const { fetch, calls } = fakeFetch(answer("ok"));
    await port({ fetch }).instance.converse({
      messages: [{ role: "user", content: [{ type: "image", format, bytes: new Uint8Array([1]) }] }],
      maxTokens: 10,
    });
    expect(calls[0]!.body.contents[0].parts[0].inlineData.mimeType).toBe(`image/${format}`);
  });

  it("passes temperature to models that still honor it", async () => {
    const { fetch, calls } = fakeFetch(answer("ok"));
    await port({ fetch, env: { GEMINI_MODEL_ID: "gemini-2.5-flash-lite" } }).instance.converse({
      ...hello,
      temperature: 0,
    });
    expect(calls[0]!.body.generationConfig).toEqual({ responseMimeType: "application/json", maxOutputTokens: 321, temperature: 0 });
  });

  it("asks thinking models for low effort, adds headroom and omits temperature", async () => {
    const { fetch, calls } = fakeFetch(answer("ok"));
    await port({ fetch, env: { GEMINI_MODEL_ID: "gemini-3.8-flash" } }).instance.converse({
      ...hello,
      temperature: 0,
    });
    expect(calls[0]!.body.generationConfig).toEqual({
      responseMimeType: "application/json",
      maxOutputTokens: 321 + 1024,
      thinkingConfig: { thinkingLevel: "LOW" },
    });
  });

  it("leaves Flash-Lite at its own thinking default", async () => {
    const { fetch, calls } = fakeFetch(answer("ok"));
    await port({ fetch, env: { GEMINI_MODEL_ID: "models/gemini-3.5-flash-lite" } }).instance.converse(hello);
    expect(calls[0]!.url).toContain("/models/gemini-3.5-flash-lite:generateContent");
    expect(calls[0]!.body.generationConfig).toEqual({ responseMimeType: "application/json", maxOutputTokens: 321 });
  });

  it("drops thought parts, counts thinking tokens as output and reports truncation", async () => {
    const { fetch } = fakeFetch({
      body: {
        candidates: [
          {
            content: { parts: [{ text: "hmm", thought: true }, { text: '{"a":' }, { text: "1}" }] },
            finishReason: "MAX_TOKENS",
          },
        ],
        usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 4, thoughtsTokenCount: 6 },
      },
    });
    const out = await port({ fetch }).instance.converse(hello);
    expect(out).toMatchObject({ text: '{"a":1}', stopReason: "max_tokens", usage: { inputTokens: 10, outputTokens: 10 } });
  });

  it("logs when Google serves a different model than the one requested", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const { fetch } = fakeFetch(answer("ok", { modelVersion: "gemini-3.5-flash-lite" }));
    await port({ fetch, env: { GEMINI_MODEL_ID: "gemini-2.5-flash" } }).instance.converse(hello);
    expect(log.mock.calls[0]![0]).toContain('"served":"gemini-3.5-flash-lite"');
  });

  it("fails on a blocked prompt instead of returning an empty answer", async () => {
    const { fetch } = fakeFetch({ body: { promptFeedback: { blockReason: "SAFETY" } } });
    await expect(port({ fetch }).instance.converse(hello)).rejects.toThrow(/SAFETY/);
  });

  it("validates the input like the other ports", async () => {
    const { fetch, calls } = fakeFetch(answer("ok"));
    await expect(port({ fetch }).instance.converse({ ...hello, maxTokens: 0 })).rejects.toThrow();
    expect(calls).toHaveLength(0);
  });
});

describe("GeminiPort errors and retries", () => {
  it("reports the HTTP status and message without the key, and does not retry a bad request", async () => {
    const { fetch, calls } = fakeFetch({ status: 400, body: { error: { message: `bad key ${KEY}` } } });
    const error = await port({ fetch }).instance.converse(hello).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(GeminiError);
    expect(error).toMatchObject({ status: 400, message: "Gemini generateContent failed with HTTP 400: bad key [redacted]" });
    expect(calls).toHaveLength(1);
  });

  it("waits as long as the server asks before retrying a rate limit", async () => {
    const { fetch, calls } = fakeFetch(
      { status: 429, body: { error: { message: "quota", details: [{ retryDelay: "7s" }] } } },
      { status: 503, headers: { "retry-after": "2" } },
      new TypeError("fetch failed"),
      answer("ok"),
    );
    const { instance, sleeps } = port({ fetch });
    await expect(instance.converse(hello)).resolves.toMatchObject({ text: "ok" });
    expect(calls).toHaveLength(4);
    expect(sleeps).toEqual([7000, 2000, 4000]);
  });

  it("gives up at once when the requested wait does not fit in the budget", async () => {
    const { fetch, calls } = fakeFetch({ status: 429, headers: { "retry-after": "3600" } });
    const { instance, sleeps } = port({ fetch, env: { AWS_LAMBDA_FUNCTION_NAME: "diagnose" } });
    await expect(instance.converse(hello)).rejects.toMatchObject({ status: 429 });
    expect(calls).toHaveLength(1);
    expect(sleeps).toEqual([]);
  });

  it("stops after six attempts", async () => {
    const { fetch, calls } = fakeFetch({ status: 500 });
    await expect(port({ fetch }).instance.converse(hello)).rejects.toMatchObject({ status: 500 });
    expect(calls).toHaveLength(6);
  });
});

describe("GeminiPort.embed", () => {
  const vector = (size: number, value = 2) => ({ body: { embedding: { values: new Array(size).fill(value) } } });

  it("asks for 512 dimensions and L2 normalizes them", async () => {
    const { fetch, calls } = fakeFetch(vector(EMBED_DIMENSIONS));
    const out = await port({ fetch }).instance.embed("disk full");
    expect(calls[0]!.url).toBe(
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-embedding-2:embedContent",
    );
    expect(calls[0]!.body).toEqual({
      model: "models/gemini-embedding-2",
      content: { parts: [{ text: "disk full" }] },
      outputDimensionality: 512,
    });
    expect(out).toHaveLength(512);
    expect(Math.hypot(...out)).toBeCloseTo(1, 10);
  });

  it.each([vector(3072), vector(EMBED_DIMENSIONS, 0), { body: {} }])("rejects an unusable vector", async (reply) => {
    const { fetch } = fakeFetch(reply);
    await expect(port({ fetch }).instance.embed("x")).rejects.toThrow(/mbedding/);
  });

  it("rejects empty text without calling the API", async () => {
    const { fetch, calls } = fakeFetch(vector(EMBED_DIMENSIONS));
    await expect(port({ fetch }).instance.embed("  ")).rejects.toThrow(/non-empty/);
    expect(calls).toHaveLength(0);
  });
});

describe("Gemini API key", () => {
  const env = { GEMINI_SECRET_NAME: "incidentlens/gemini-api-key" };
  const keyUsed = async (secret: string) => {
    const { fetch, calls } = fakeFetch(answer("ok"));
    const { client } = fakeSecrets(secret);
    await port({ fetch, secrets: client, env }).instance.converse(hello);
    return calls[0]!.headers["x-goog-api-key"];
  };

  it("reads a plain or a JSON secret, which wins over GEMINI_API_KEY", async () => {
    expect(await keyUsed("plain-secret\n")).toBe("plain-secret");
    expect(await keyUsed('{"apiKey":"json-secret"}')).toBe("json-secret");
  });

  it("reads the secret once while warm, even for concurrent calls", async () => {
    const { fetch } = fakeFetch(answer("ok"));
    const { client, reads } = fakeSecrets("s3cr3t");
    const { instance } = port({ fetch, secrets: client, env });
    await Promise.all([instance.converse(hello), instance.converse(hello)]);
    await instance.converse(hello);
    expect(reads).toEqual(["incidentlens/gemini-api-key"]);
  });

  it("retries a failed read and re-reads after the key is refused", async () => {
    const { fetch, calls } = fakeFetch(
      { status: 400, body: { error: { details: [{ reason: "API_KEY_INVALID" }] } } },
      answer("ok"),
    );
    const { client, reads } = fakeSecrets(new Error("throttled"), "old-key", "new-key");
    const { instance } = port({ fetch, secrets: client, env });
    await expect(instance.converse(hello)).rejects.toThrow("throttled");
    await expect(instance.converse(hello)).rejects.toMatchObject({ status: 400 });
    await instance.converse(hello);
    expect(reads).toHaveLength(3);
    expect(calls.map((c) => c.headers["x-goog-api-key"])).toEqual(["old-key", "new-key"]);
  });

  it.each(['{"apiKey": "leak-me', '{"key":"leak-me"}', "", undefined])(
    "rejects a malformed secret without quoting it (%j)",
    async (secret) => {
      const { client } = fakeSecrets(secret);
      const error = await port({ secrets: client, env }).instance.converse(hello).catch((e: Error) => e);
      expect((error as Error).message).toContain("incidentlens/gemini-api-key");
      expect((error as Error).message).not.toContain("leak-me");
    },
  );

  it("needs one of the two sources, but only when a call is made", async () => {
    const instance = new GeminiPort({ env: {} });
    await expect(instance.embed("x")).rejects.toThrow(/GEMINI_SECRET_NAME/);
  });

  it("traces the secret read and both Gemini calls", async () => {
    const names: string[] = [];
    setTracer({
      getSegment: () => ({
        addNewSubsegment: (name) => {
          names.push(name);
          return { addError: () => {}, close: () => {} };
        },
      }),
    });
    const { fetch } = fakeFetch(answer("ok"), { body: { embedding: { values: new Array(512).fill(1) } } });
    const { client } = fakeSecrets("s3cr3t");
    const { instance } = port({ fetch, secrets: client, env });
    await instance.converse(hello);
    await instance.embed("x");
    expect(names).toEqual(["Gemini.GenerateContent", "SecretsManager.GetSecretValue", "Gemini.EmbedContent"]);
  });
});

describe("createLlmPort", () => {
  const bedrockEnv = () => {
    vi.stubEnv("BEDROCK_REGION", "us-east-1");
    vi.stubEnv("BEDROCK_MODEL_ID", "us.amazon.nova-lite-v1:0");
    vi.stubEnv("BEDROCK_EMBED_MODEL_ID", "amazon.titan-embed-text-v2:0");
  };

  it.each([undefined, "", "bedrock"])("builds the Bedrock adapter for %j", (provider) => {
    bedrockEnv();
    expect(createLlmPort({ LLM_PROVIDER: provider })).toBeInstanceOf(AwsBedrockPort);
  });

  it("builds the Gemini adapter with its own model IDs", () => {
    const instance = createLlmPort({ LLM_PROVIDER: "gemini", GEMINI_MODEL_ID: "gemini-3.5-flash-lite" });
    expect(instance).toBeInstanceOf(GeminiPort);
    expect(instance.config).toMatchObject({
      modelId: "gemini-3.5-flash-lite",
      embedModelId: "gemini-embedding-2",
      embedDimensions: 512,
    });
  });

  it("rejects unknown providers", () => {
    expect(() => createLlmPort({ LLM_PROVIDER: "openai" })).toThrow(/LLM_PROVIDER/);
  });
});
