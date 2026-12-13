import { getJson, type ObjectStore } from "../runtime/store";
import { type SearchableIndex, toSearchable } from "./hybrid";
import { RunbooksIndexSchema } from "./index-schema";

const cache = new Map<string, { version: string; index: Promise<SearchableIndex | undefined> }>();

/**
 * Parsed once per warm Lambda container and re-read when the object changes, so a new ingest is
 * used at once. A missing index resolves to `undefined` and is looked for again next time.
 */
export async function loadIndex(store: ObjectStore, key: string): Promise<SearchableIndex | undefined> {
  const version = await store.version(key);
  if (version === undefined) return undefined;
  let entry = cache.get(key);
  if (entry?.version !== version) {
    const index = getJson(store, key).then((json) =>
      json === undefined ? undefined : toSearchable(RunbooksIndexSchema.parse(json)),
    );
    entry = { version, index };
    cache.set(key, entry);
    index.then(
      (loaded) => loaded ?? cache.delete(key),
      () => cache.delete(key),
    );
  }
  return entry.index;
}

export const clearIndexCache = (): void => cache.clear();
