import { intEnv } from "../env";
import type { Table } from "../runtime/table";

export const DEFAULT_MAX_DAILY_LIVE_CALLS = 200;
const MAX_ATTEMPTS = 5;
const COUNTER_TTL_SECONDS = 2 * 24 * 60 * 60;

/** One counter item per UTC day. */
export const usagePk = (nowMs: number): string => `USAGE#${new Date(nowMs).toISOString().slice(0, 10)}`;

export const maxDailyLiveCalls = (): number => intEnv("MAX_DAILY_LIVE_CALLS", DEFAULT_MAX_DAILY_LIVE_CALLS);

/**
 * Reserves `calls` live Bedrock calls for today. Returns false when that would exceed the cap.
 * Uses a conditional put (compare-and-swap on `count`) because the API role has no UpdateItem.
 */
export async function reserveLiveCalls(table: Table, calls: number, nowMs: number, cap = maxDailyLiveCalls()): Promise<boolean> {
  const pk = usagePk(nowMs);
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const current = await table.get(pk);
    const count = typeof current?.count === "number" ? current.count : undefined;
    if ((count ?? 0) + calls > cap) return false;
    const written = await table.put(
      { pk, count: (count ?? 0) + calls, expiresAt: Math.floor(nowMs / 1000) + COUNTER_TTL_SECONDS },
      { attribute: "count", expected: count },
    );
    if (written) return true;
  }
  // Could not win the race: refuse rather than risk going over the cap.
  return false;
}
