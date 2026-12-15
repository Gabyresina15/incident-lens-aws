import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import sampleResult from "../../contracts/test/data/incident-result.json";
import { runLiveAnalysis, type LiveProgress } from "../src/lib/api";

const id = sampleResult.incidentId;
const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const done = () => reply(200, { incidentId: id, state: "COMPLETED", result: sampleResult });
const processing = () => reply(200, { incidentId: id, state: "PROCESSING" });

/** Answers POST /incidents, then one scripted outcome per poll. */
function fakeApi(...polls: Array<() => Response>) {
  const fetch = vi.fn(async (_url: string, init?: RequestInit) => {
    if (init?.method === "POST") return reply(202, { incidentId: id, state: "PROCESSING", cacheHit: false });
    const next = polls.length > 1 ? polls.shift()! : polls[0]!;
    return next();
  });
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

function run(signal?: AbortSignal) {
  const progress: LiveProgress[] = [];
  const promise = runLiveAnalysis({
    baseUrl: "https://api.test",
    title: "t",
    inlineLogs: "ERROR db down",
    onProgress: (p) => progress.push(p),
    signal,
  });
  // Keeps a rejection from being reported as unhandled while the fake timers run.
  promise.catch(() => {});
  return { promise, progress };
}

const offline = (): Response => {
  throw new TypeError("Failed to fetch");
};

describe("polling", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("rides out an early 404, a 429, a 503 and a network error", async () => {
    const fetch = fakeApi(() => reply(404, {}), () => reply(429, {}), () => reply(503, {}), offline, done);
    const { promise, progress } = run();
    await vi.advanceTimersByTimeAsync(60_000);
    await expect(promise).resolves.toMatchObject({ incidentId: id });
    expect(fetch).toHaveBeenCalledTimes(6);
    expect(progress.some((p) => p.message.startsWith("Reintentando"))).toBe(true);
  });

  it("backs off exponentially", async () => {
    const fetch = fakeApi(() => reply(429, {}));
    run();
    const polls = () => fetch.mock.calls.length - 1;
    await vi.advanceTimersByTimeAsync(0);
    expect(polls()).toBe(1);
    for (const [wait, total] of [[2_000, 2], [4_000, 3], [8_000, 4]] as const) {
      await vi.advanceTimersByTimeAsync(wait - 1);
      expect(polls()).toBe(total - 1);
      await vi.advanceTimersByTimeAsync(1);
      expect(polls()).toBe(total);
    }
  });

  it("gives up after six failures in a row", async () => {
    const fetch = fakeApi(() => reply(429, {}));
    const { promise } = run();
    await vi.advanceTimersByTimeAsync(120_000);
    await expect(promise).rejects.toThrow(/6 intentos \(HTTP 429\)/);
    expect(fetch).toHaveBeenCalledTimes(7);
  });

  it("counts only consecutive failures", async () => {
    const busy = () => reply(429, {});
    const five = [busy, busy, busy, busy, busy];
    fakeApi(...five, processing, ...five, done);
    const { promise } = run();
    await vi.advanceTimersByTimeAsync(120_000);
    await expect(promise).resolves.toMatchObject({ incidentId: id });
  });

  it("does not retry other client errors", async () => {
    const fetch = fakeApi(() => reply(403, {}));
    const { promise } = run();
    await vi.advanceTimersByTimeAsync(1_000);
    await expect(promise).rejects.toThrow(/HTTP 403/);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("stops during a backoff when cancelled", async () => {
    const fetch = fakeApi(() => reply(429, {}));
    const controller = new AbortController();
    const { promise } = run(controller.signal);
    await vi.advanceTimersByTimeAsync(500);
    controller.abort();
    await expect(promise).rejects.toMatchObject({ name: "AbortError" });
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});
