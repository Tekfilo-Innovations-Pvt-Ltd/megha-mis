// A small "stale-while-revalidate" cache for report data kept in the server's
// memory. The ERP is a remote database: each query is fast on the server
// (30–90 ms) but the round trips and row transfer make a whole report load take
// seconds, so a result is kept and reused:
// - younger than `freshMs`: returned as is;
// - older, but younger than `staleMs`: returned at once, and reloaded in the
//   background for the next request;
// - older than that, or `force`: loaded now.
// Identical loads in flight share one promise; a failed load is not kept.
// Callers must not modify what they get back.

export interface Cached<T> {
  value: T;
  loadedAt: number; // ms since epoch — "data as of"
}

interface Entry<T> {
  loadedAt: number;
  value: Promise<Cached<T>>;
  refreshing: boolean;
}

export function createSwrCache<T>(opts: { freshMs: number; staleMs: number; max: number }) {
  const entries = new Map<string, Entry<T>>();

  const load = (key: string, loader: () => Promise<T>) => {
    const value = loader().then((v) => ({ value: v, loadedAt: Date.now() }));
    const entry: Entry<T> = { loadedAt: Date.now(), value, refreshing: false };
    value.catch(() => {
      if (entries.get(key) === entry) entries.delete(key);
    });
    return entry;
  };

  return {
    async get(key: string, loader: () => Promise<T>, force = false): Promise<Cached<T>> {
      const now = Date.now();
      for (const [k, e] of Array.from(entries)) if (now - e.loadedAt > opts.staleMs) entries.delete(k);
      const hit = entries.get(key);
      if (hit && !force) {
        if (now - hit.loadedAt > opts.freshMs && !hit.refreshing) {
          // Serve the old result; reload behind it.
          hit.refreshing = true;
          const next = load(key, loader);
          next.value.then(
            () => entries.set(key, next),
            () => (hit.refreshing = false),
          );
        }
        return hit.value;
      }
      const entry = load(key, loader);
      entries.delete(key);
      entries.set(key, entry);
      while (entries.size > opts.max) entries.delete(entries.keys().next().value!);
      return entry.value;
    },
  };
}
