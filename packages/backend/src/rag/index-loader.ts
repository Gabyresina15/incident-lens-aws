import { getJson, type ObjectStore } from "../runtime/store";
import { type SearchableIndex, toSearchable } from "./hybrid";
import { RunbooksIndexSchema } from "./index-schema";

const cache = new Map<string, Promise<SearchableIndex | undefined>>();

/** Loaded once per warm Lambda container. A missing index resolves to `undefined` and is retried next time. */
export function loadIndex(store: ObjectStore, key: string): Promise<SearchableIndex | undefined> {
  let pending = cache.get(key);
  if (!pending) {
    pending = getJson(store, key).then((json) =>
      json === undefined ? undefined : toSearchable(RunbooksIndexSchema.parse(json)),
    );
    cache.set(key, pending);
    pending.then(
      (index) => index ?? cache.delete(key),
      () => cache.delete(key),
    );
  }
  return pending;
}

export const clearIndexCache = (): void => cache.clear();
