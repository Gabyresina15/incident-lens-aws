import { intEnv } from "../env";
import type { Table } from "../runtime/table";

export const DEFAULT_MAX_DAILY_LIVE_CALLS = 200;
export const DEFAULT_MAX_DAILY_UPLOADS = 50;
const MAX_ATTEMPTS = 5;
const COUNTER_TTL_SECONDS = 2 * 24 * 60 * 60;

/** One counter item per UTC day. */
export const usagePk = (nowMs: number): string => `USAGE#${new Date(nowMs).toISOString().slice(0, 10)}`;

export const uploadsPk = (nowMs: number): string => `UPLOADS#${new Date(nowMs).toISOString().slice(0, 10)}`;

export const maxDailyLiveCalls = (): number => intEnv("MAX_DAILY_LIVE_CALLS", DEFAULT_MAX_DAILY_LIVE_CALLS);
export const maxDailyUploads = (): number => intEnv("MAX_DAILY_UPLOADS", DEFAULT_MAX_DAILY_UPLOADS);

/**
 * Adds `amount` to the day's counter at `pk`. Returns false when that would exceed `cap`.
 * Uses a conditional put (compare-and-swap on `count`) because the API role has no UpdateItem.
 */
async function reserve(table: Table, pk: string, amount: number, nowMs: number, cap: number): Promise<boolean> {
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const current = await table.get(pk);
    const count = typeof current?.count === "number" ? current.count : undefined;
    if ((count ?? 0) + amount > cap) return false;
    const written = await table.put(
      { pk, count: (count ?? 0) + amount, expiresAt: Math.floor(nowMs / 1000) + COUNTER_TTL_SECONDS },
      { attribute: "count", expected: count },
    );
    if (written) return true;
  }
  // Could not win the race: refuse rather than risk going over the cap.
  return false;
}

/** Reserves `calls` live model calls for today. */
export const reserveLiveCalls = (table: Table, calls: number, nowMs: number, cap = maxDailyLiveCalls()) =>
  reserve(table, usagePk(nowMs), calls, nowMs, cap);

/** Reserves one upload URL for today, which bounds what anonymous callers can store. */
export const reserveUpload = (table: Table, nowMs: number, cap = maxDailyUploads()) =>
  reserve(table, uploadsPk(nowMs), 1, nowMs, cap);
