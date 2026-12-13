import { ConditionalCheckFailedException } from "@aws-sdk/client-dynamodb";
import { GetObjectCommand, HeadObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import { type DynamoDBDocumentClient, GetCommand, PutCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import type { S3Client } from "@aws-sdk/client-s3";
import { EMBED_DIMENSIONS, METRIC_UNITS } from "@incidentlens/contracts";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AwsBedrockPort, type BedrockClientLike } from "../src/bedrock/aws-bedrock-port";
import { emitMetrics, logEvent } from "../src/observability/emf";
import { setTracer, traced } from "../src/observability/xray";
import { S3ObjectStore } from "../src/runtime/store";
import { DynamoTable } from "../src/runtime/table";

function recordingTracer() {
  const events: string[] = [];
  setTracer({
    getSegment: () => ({
      addNewSubsegment: (name) => {
        events.push(`open ${name}`);
        return {
          addError: (error) => events.push(`error ${name}: ${error.message}`),
          close: () => events.push(`close ${name}`),
        };
      },
    }),
  });
  return events;
}

afterEach(() => {
  setTracer(undefined);
  vi.unstubAllEnvs();
});

describe("EMF", () => {
  it("prints one JSON line with the metric directive and values", () => {
    const lines: string[] = [];
    emitMetrics({ VisionMs: 120, Tokens: 900, RrfScore: 0.75 }, (line) => lines.push(line));
    expect(lines).toHaveLength(1);
    expect(lines[0]).not.toContain("\n");
    const record = JSON.parse(lines[0]!);
    expect(record).toMatchObject({ Service: "pipeline", VisionMs: 120, Tokens: 900, RrfScore: 0.75 });
    expect(record._aws.CloudWatchMetrics).toEqual([
      {
        Namespace: "IncidentLens",
        Dimensions: [["Service"]],
        Metrics: [
          { Name: "VisionMs", Unit: "Milliseconds" },
          { Name: "Tokens", Unit: "Count" },
          { Name: "RrfScore", Unit: "None" },
        ],
      },
    ]);
    expect(Number.isInteger(record._aws.Timestamp)).toBe(true);
  });

  it("covers every metric the dashboard reads and prints nothing for no metrics", () => {
    expect(Object.keys(METRIC_UNITS).sort()).toEqual(["CitationsRejected", "ConverseMs", "RagMs", "RrfScore", "Tokens", "VisionMs"]);
    const lines: string[] = [];
    emitMetrics({}, (line) => lines.push(line));
    expect(lines).toEqual([]);
  });

  it("writes to stdout by default and logs structured events", () => {
    const spy = vi.spyOn(console, "log").mockImplementation(() => {});
    emitMetrics({ CitationsRejected: 2 });
    logEvent("WARN", "something", { incidentId: "inc_1" });
    expect(JSON.parse(spy.mock.calls[0]![0] as string).CitationsRejected).toBe(2);
    expect(JSON.parse(spy.mock.calls[1]![0] as string)).toEqual({ level: "WARN", message: "something", incidentId: "inc_1" });
    spy.mockRestore();
  });
});

describe("X-Ray", () => {
  it("is a no-op without the daemon", async () => {
    vi.stubEnv("AWS_XRAY_DAEMON_ADDRESS", "");
    expect(await traced("Anything", async () => 42)).toBe(42);
    await expect(traced("Anything", async () => Promise.reject(new Error("boom")))).rejects.toThrow("boom");
  });

  it("opens and closes a subsegment around the work, recording errors", async () => {
    const events = recordingTracer();
    expect(await traced("Ok", async () => "done")).toBe("done");
    await expect(traced("Bad", async () => Promise.reject(new Error("boom")))).rejects.toThrow("boom");
    expect(events).toEqual(["open Ok", "close Ok", "open Bad", "error Bad: boom", "close Bad"]);
  });

  it("never lets a tracing failure break the work", async () => {
    setTracer({ getSegment: () => { throw new Error("no segment"); } });
    expect(await traced("Ok", async () => 1)).toBe(1);
    setTracer({ getSegment: () => undefined });
    expect(await traced("Ok", async () => 2)).toBe(2);
    setTracer({
      getSegment: () => ({
        addNewSubsegment: () => ({
          addError: () => { throw new Error("x"); },
          close: () => { throw new Error("y"); },
        }),
      }),
    });
    expect(await traced("Ok", async () => 3)).toBe(3);
  });

  it("wraps Bedrock, S3 and DynamoDB calls", async () => {
    const events = recordingTracer();
    const bedrockClient = {
      send: async (command: unknown) =>
        command instanceof Object && "input" in command && "body" in (command.input as object)
          ? { body: new TextEncoder().encode(JSON.stringify({ embedding: Array.from({ length: EMBED_DIMENSIONS }, () => 0) })) }
          : { output: { message: { content: [{ text: "hi" }] } }, stopReason: "end_turn" },
    } as unknown as BedrockClientLike;
    const bedrock = new AwsBedrockPort({
      client: bedrockClient,
      config: { region: "us-east-1", modelId: "us.amazon.nova-lite-v1:0", embedModelId: "amazon.titan-embed-text-v2:0", embedDimensions: 512 },
    });
    await bedrock.converse({ messages: [{ role: "user", content: [{ type: "text", text: "hi" }] }], maxTokens: 10 });
    await bedrock.embed("hi");

    const s3Commands: unknown[] = [];
    const store = new S3ObjectStore("bucket", {
      send: async (command: unknown) => {
        s3Commands.push(command);
        if (command instanceof GetObjectCommand) {
          if (command.input.Key === "missing") throw Object.assign(new Error("nope"), { name: "NoSuchKey" });
          return { Body: { transformToByteArray: async () => Uint8Array.from([104, 105]) } };
        }
        if (command instanceof HeadObjectCommand) {
          if (command.input.Key === "missing") throw Object.assign(new Error("nope"), { $metadata: { httpStatusCode: 403 } });
          return { ETag: '"abc"' };
        }
        return {};
      },
    } as unknown as S3Client);
    await store.put("runs/x/a.json", "{}", "application/json");
    expect(await store.get("runs/x/a.json")).toEqual(Uint8Array.from([104, 105]));
    expect(await store.get("missing")).toBeUndefined();
    expect(await store.version("runs/x/a.json")).toBe('"abc"');
    expect(await store.version("missing")).toBeUndefined();
    expect((s3Commands[0] as PutObjectCommand).input).toMatchObject({ Bucket: "bucket", Key: "runs/x/a.json", ContentType: "application/json" });

    const dynamoCommands: Array<GetCommand | PutCommand | UpdateCommand> = [];
    const table = new DynamoTable("table", {
      send: async (command: GetCommand | PutCommand | UpdateCommand) => {
        dynamoCommands.push(command);
        if (command instanceof GetCommand) return { Item: { pk: "A", count: 3 } };
        if (command instanceof PutCommand && command.input.ExpressionAttributeValues?.[":expected"] === 99) {
          throw new ConditionalCheckFailedException({ message: "stale", $metadata: {} });
        }
        return {};
      },
    } as unknown as DynamoDBDocumentClient);
    expect(await table.get("A")).toEqual({ pk: "A", count: 3 });
    expect((dynamoCommands[0] as GetCommand).input.ConsistentRead).toBe(true);
    expect(await table.put({ pk: "A", count: 4 }, { attribute: "count", expected: 3 })).toBe(true);
    expect(await table.put({ pk: "A", count: 4 }, { attribute: "count", expected: 99 })).toBe(false);
    expect(await table.put({ pk: "B", count: 1 }, { attribute: "count", expected: undefined })).toBe(true);
    await table.update("A", { state: "COMPLETED" });
    expect((dynamoCommands[1] as PutCommand).input).toMatchObject({
      ConditionExpression: "#a = :expected",
      ExpressionAttributeNames: { "#a": "count" },
      ExpressionAttributeValues: { ":expected": 3 },
    });
    expect((dynamoCommands[3] as PutCommand).input.ConditionExpression).toBe("attribute_not_exists(#pk)");
    expect((dynamoCommands[4] as UpdateCommand).input).toMatchObject({
      UpdateExpression: "SET #n0 = :v0",
      ExpressionAttributeNames: { "#n0": "state" },
      ExpressionAttributeValues: { ":v0": "COMPLETED" },
    });

    expect(events.filter((e) => e.startsWith("open")).map((e) => e.slice(5))).toEqual([
      "Bedrock.Converse",
      "Bedrock.Embed",
      "S3.PutObject",
      "S3.GetObject",
      "S3.GetObject",
      "S3.HeadObject",
      "S3.HeadObject",
      "DynamoDB.GetItem",
      "DynamoDB.PutItem",
      "DynamoDB.PutItem",
      "DynamoDB.PutItem",
      "DynamoDB.UpdateItem",
    ]);
    expect(events.filter((e) => e.startsWith("close"))).toHaveLength(12);
  });
});
