import {
  cachePk,
  CreateIncidentResponseSchema,
  GetIncidentResponseSchema,
  incidentPk,
  UploadResponseSchema,
} from "@incidentlens/contracts";
import type { APIGatewayProxyEventV2 } from "aws-lambda";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApiHandler } from "../src/handlers/api";
import { reserveLiveCalls, usagePk } from "../src/pipeline/daily-cap";
import { runPipeline } from "../src/pipeline/run";
import { clearIndexCache } from "../src/rag/index-loader";
import { getJson } from "../src/runtime/store";
import { MemoryTable } from "../src/runtime/table";
import { LOGS, makeDeps, NOW, SCREENSHOT_KEY, seedIndex, type TestDeps } from "./helpers";

function request(deps: TestDeps, routeKey: string, body?: unknown, id?: string) {
  const event = {
    routeKey,
    body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
    isBase64Encoded: false,
    pathParameters: id ? { id } : undefined,
  } as unknown as APIGatewayProxyEventV2;
  return createApiHandler(() => deps)(event).then((res) => ({
    status: res.statusCode,
    headers: res.headers ?? {},
    body: JSON.parse(res.body ?? "null") as Record<string, unknown>,
  }));
}

afterEach(() => {
  vi.unstubAllEnvs();
  clearIndexCache();
});

describe("POST /uploads", () => {
  it("returns a presigned POST for an allowed file", async () => {
    const deps = makeDeps();
    const res = await request(deps, "POST /uploads", { fileName: "dashboard.png", contentType: "image/png" });
    expect(res.status).toBe(201);
    const body = UploadResponseSchema.parse(res.body);
    expect(body.key).toMatch(/^uploads\/[0-9a-f-]{36}\/dashboard\.png$/);
    expect(body.fields["Content-Type"]).toBe("image/png");
  });

  it("rejects other content types, path traversal and bodies that are not JSON", async () => {
    const deps = makeDeps();
    expect((await request(deps, "POST /uploads", { fileName: "x.exe", contentType: "application/x-msdownload" })).status).toBe(400);
    expect((await request(deps, "POST /uploads", { fileName: "../../x.png", contentType: "image/png" })).status).toBe(400);
    expect((await request(deps, "POST /uploads", "{oops")).status).toBe(400);
  });
});

describe("POST /incidents", () => {
  it("stores the input, records the incident and starts the pipeline", async () => {
    const deps = makeDeps();
    const res = await request(deps, "POST /incidents", { title: "Checkout down", logs: LOGS });
    expect(res.status).toBe(202);
    const body = CreateIncidentResponseSchema.parse(res.body);
    expect(body).toMatchObject({ state: "PROCESSING", cacheHit: false });
    expect(deps.executions).toHaveLength(1);
    const state = deps.executions[0]!;
    expect(state.incidentId).toBe(body.incidentId);
    expect(state.cacheKey).toMatch(/^[0-9a-f]{64}$/);
    expect(await getJson(deps.store, state.inputKey)).toEqual({ title: "Checkout down", logs: LOGS });
    expect((await deps.table.get(incidentPk(body.incidentId)))?.state).toBe("PROCESSING");
  });

  it("rejects invalid input and references to uploads that do not exist", async () => {
    const deps = makeDeps();
    expect((await request(deps, "POST /incidents", { title: "no evidence" })).status).toBe(400);
    expect((await request(deps, "POST /incidents", { title: "t", logs: LOGS, extra: 1 })).status).toBe(400);
    expect((await request(deps, "POST /incidents", { title: "t", screenshotKey: SCREENSHOT_KEY })).status).toBe(400);
    expect(deps.executions).toHaveLength(0);
    expect(await deps.table.get(usagePk(NOW))).toBeUndefined();
  });

  it("serves an identical request from the SHA-256 cache without starting a run", async () => {
    const deps = makeDeps();
    await seedIndex(deps);
    const input = { title: "Checkout requests timing out", logs: LOGS };
    const first = CreateIncidentResponseSchema.parse((await request(deps, "POST /incidents", input)).body);
    await runPipeline(deps, deps.executions[0]!);

    const again = await request(deps, "POST /incidents", input);
    expect(again.status).toBe(200);
    expect(again.body).toEqual({ incidentId: first.incidentId, state: "COMPLETED", cacheHit: true });
    expect(deps.executions).toHaveLength(1);
    expect((await deps.table.get(usagePk(NOW)))?.count).toBe(2);

    const restamped = await request(deps, "POST /incidents", { ...input, occurredAt: "2026-11-03T10:20:00.000Z" });
    expect(restamped.body).toEqual({ incidentId: first.incidentId, state: "COMPLETED", cacheHit: true });

    const changed = await request(deps, "POST /incidents", { ...input, logs: `${LOGS}\n` });
    expect(changed.body.cacheHit).toBe(false);
  });

  it("ignores a cache entry whose incident has expired", async () => {
    const deps = makeDeps();
    await seedIndex(deps);
    const input = { title: "Checkout requests timing out", logs: LOGS };
    const first = CreateIncidentResponseSchema.parse((await request(deps, "POST /incidents", input)).body);
    await runPipeline(deps, deps.executions[0]!);
    const incident = (await deps.table.get(incidentPk(first.incidentId)))!;
    await deps.table.put({ ...incident, expiresAt: Math.floor(deps.now() / 1000) - 1 });

    const again = await request(deps, "POST /incidents", input);
    expect(again.status).toBe(202);
    expect(again.body.incidentId).not.toBe(first.incidentId);
  });

  it("keys the cache on the uploaded bytes, not on the upload key", async () => {
    const deps = makeDeps();
    await deps.store.put(SCREENSHOT_KEY, Uint8Array.from([1, 2, 3]));
    await request(deps, "POST /incidents", { title: "t", logs: LOGS, screenshotKey: SCREENSHOT_KEY });
    await deps.store.put(SCREENSHOT_KEY, Uint8Array.from([9, 9, 9]));
    await request(deps, "POST /incidents", { title: "t", logs: LOGS, screenshotKey: SCREENSHOT_KEY });
    expect(deps.executions[0]!.cacheKey).not.toBe(deps.executions[1]!.cacheKey);
  });
});

describe("daily cap", () => {
  it("returns 429 once MAX_DAILY_LIVE_CALLS is reached and starts nothing", async () => {
    vi.stubEnv("MAX_DAILY_LIVE_CALLS", "4");
    const deps = makeDeps();
    for (const n of [1, 2]) {
      expect((await request(deps, "POST /incidents", { title: `incident ${n}`, logs: LOGS })).status).toBe(202);
    }
    const res = await request(deps, "POST /incidents", { title: "incident 3", logs: LOGS });
    expect(res.status).toBe(429);
    expect(res.headers["retry-after"]).toBeDefined();
    expect(res.body.error).toMatch(/limit/i);
    expect(deps.executions).toHaveLength(2);
    expect((await deps.table.get(usagePk(NOW)))?.count).toBe(4);
  });

  it("still serves cached results after the cap is reached", async () => {
    vi.stubEnv("MAX_DAILY_LIVE_CALLS", "2");
    const deps = makeDeps();
    await seedIndex(deps);
    const input = { title: "Checkout requests timing out", logs: LOGS };
    await request(deps, "POST /incidents", input);
    await runPipeline(deps, deps.executions[0]!);
    expect((await request(deps, "POST /incidents", { title: "another", logs: LOGS })).status).toBe(429);
    const cached = await request(deps, "POST /incidents", input);
    expect(cached.status).toBe(200);
    expect(cached.body.cacheHit).toBe(true);
  });

  it("counts a screenshot run as three calls and resets on the next UTC day", async () => {
    vi.stubEnv("MAX_DAILY_LIVE_CALLS", "3");
    const deps = makeDeps();
    await deps.store.put(SCREENSHOT_KEY, Uint8Array.from([1]));
    expect((await request(deps, "POST /incidents", { title: "a", logs: LOGS, screenshotKey: SCREENSHOT_KEY })).status).toBe(202);
    expect((await request(deps, "POST /incidents", { title: "b", logs: LOGS })).status).toBe(429);
    deps.clock.now += 24 * 60 * 60 * 1000;
    expect((await request(deps, "POST /incidents", { title: "b", logs: LOGS })).status).toBe(202);
  });

  it("defaults to 200 calls a day", async () => {
    const table = new MemoryTable();
    for (let i = 0; i < 100; i++) expect(await reserveLiveCalls(table, 2, NOW)).toBe(true);
    expect(await reserveLiveCalls(table, 1, NOW)).toBe(false);
  });

  it("never exceeds the cap under concurrent requests", async () => {
    const table = new MemoryTable();
    const results = await Promise.all(Array.from({ length: 20 }, () => reserveLiveCalls(table, 1, NOW, 5)));
    expect(results.filter(Boolean).length).toBeLessThanOrEqual(5);
    expect((await table.get(usagePk(NOW)))?.count).toBeLessThanOrEqual(5);
  });
});

describe("upload cap", () => {
  const body = { fileName: "app.log", contentType: "text/plain" };

  it("returns 429 once MAX_DAILY_UPLOADS URLs were issued, without touching the model cap", async () => {
    vi.stubEnv("MAX_DAILY_UPLOADS", "2");
    const deps = makeDeps();
    for (let i = 0; i < 2; i++) expect((await request(deps, "POST /uploads", body)).status).toBe(201);
    const res = await request(deps, "POST /uploads", body);
    expect(res.status).toBe(429);
    expect(res.headers["retry-after"]).toBeDefined();
    expect((await request(deps, "POST /incidents", { title: "t", logs: LOGS })).status).toBe(202);
    deps.clock.now += 24 * 60 * 60 * 1000;
    expect((await request(deps, "POST /uploads", body)).status).toBe(201);
  });

  it("does not count rejected requests", async () => {
    vi.stubEnv("MAX_DAILY_UPLOADS", "1");
    const deps = makeDeps();
    expect((await request(deps, "POST /uploads", { fileName: "x", contentType: "text/html" })).status).toBe(400);
    expect((await request(deps, "POST /uploads", body)).status).toBe(201);
  });
});

describe("result cache and the verifier rules", () => {
  it("changes the cache key with the mechanism rule, so an old false diagnosis is not served again", async () => {
    const input = { title: "Checkout down", logs: LOGS };
    const current = makeDeps();
    await request(current, "POST /incidents", input);

    vi.resetModules();
    vi.doMock("../src/pipeline/mechanism", () => ({ MECHANISM_RULE_VERSION: 0 }));
    const { createApiHandler: previousRule } = await import("../src/handlers/api");
    const previous = makeDeps();
    await previousRule(() => previous)({
      routeKey: "POST /incidents",
      body: JSON.stringify(input),
      isBase64Encoded: false,
    } as unknown as APIGatewayProxyEventV2);
    vi.doUnmock("../src/pipeline/mechanism");
    vi.resetModules();

    expect(current.executions[0]!.cacheKey).not.toBe(previous.executions[0]!.cacheKey);
  });
});

describe("result cache and the runbook index", () => {
  it("misses the cache after the index changes", async () => {
    const deps = makeDeps();
    await seedIndex(deps);
    const input = { title: "Checkout requests timing out", logs: LOGS };
    await request(deps, "POST /incidents", input);
    await runPipeline(deps, deps.executions[0]!);
    expect((await request(deps, "POST /incidents", input)).body.cacheHit).toBe(true);
    await deps.store.put("runbooks-index.json", JSON.stringify({ changed: true }));
    expect((await request(deps, "POST /incidents", input)).body.cacheHit).toBe(false);
  });
});

describe("GET /incidents/{id}", () => {
  it("says why when the model's answer was truncated", async () => {
    const deps = makeDeps();
    const { incidentId } = CreateIncidentResponseSchema.parse(
      (await request(deps, "POST /incidents", { title: "t", logs: LOGS })).body,
    );
    const item = (await deps.table.get(incidentPk(incidentId)))!;
    await deps.table.put({ ...item, state: "FAILED", error: "ModelOutputTruncatedError" });
    const res = GetIncidentResponseSchema.parse((await request(deps, "GET /incidents/{id}", undefined, incidentId)).body);
    expect(res).toMatchObject({ state: "FAILED", error: expect.stringContaining("cut off") });
  });

  it("reports PROCESSING, then the verified result", async () => {
    const deps = makeDeps();
    await seedIndex(deps);
    const { incidentId } = CreateIncidentResponseSchema.parse(
      (await request(deps, "POST /incidents", { title: "Checkout requests timing out", logs: LOGS })).body,
    );
    expect((await request(deps, "GET /incidents/{id}", undefined, incidentId)).body).toEqual({ incidentId, state: "PROCESSING" });

    await runPipeline(deps, deps.executions[0]!);
    const done = GetIncidentResponseSchema.parse((await request(deps, "GET /incidents/{id}", undefined, incidentId)).body);
    expect(done.state).toBe("COMPLETED");
    if (done.state === "COMPLETED") expect(done.result.status).toBe("DIAGNOSED");
  });

  it("reports FAILED for a failed or stale run, and 404 for unknown, malformed or expired ids", async () => {
    const deps = makeDeps();
    const { incidentId } = CreateIncidentResponseSchema.parse(
      (await request(deps, "POST /incidents", { title: "t", logs: LOGS })).body,
    );
    deps.clock.now += 7 * 60 * 1000;
    expect((await request(deps, "GET /incidents/{id}", undefined, incidentId)).body.state).toBe("FAILED");
    expect((await request(deps, "GET /incidents/{id}", undefined, "inc_does-not-exist")).status).toBe(404);
    expect((await request(deps, "GET /incidents/{id}", undefined, "../etc/passwd")).status).toBe(404);
    deps.clock.now += 365 * 24 * 60 * 60 * 1000;
    expect((await request(deps, "GET /incidents/{id}", undefined, incidentId)).status).toBe(404);
    expect((await request(deps, "DELETE /incidents/{id}", undefined, incidentId)).status).toBe(404);
    expect(await deps.table.get(cachePk("x"))).toBeUndefined();
  });
});
