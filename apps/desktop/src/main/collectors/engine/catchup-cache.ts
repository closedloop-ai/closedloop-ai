import { type Stats, statSync } from "node:fs";
import type {
  IngestStorePort,
  IngestStoreSnapshot,
} from "./ingest-store-port.js";

const PERSIST_VERSION = 2;

type SeenEntry = {
  mtimeMs: number;
  size: number;
  extraMtimeMs?: number;
  noSession?: boolean;
  noSessionKey?: string;
};

export type CatchupCache = {
  isUnchanged(
    filePath: string,
    extraMtimeMs?: number | null
  ): { unchanged: boolean; stat: Stats | null; yieldedNoSession: boolean };
  markSeen(filePath: string): void;
  markSeenWith(
    filePath: string,
    stat: Stats | null,
    extraMtimeMs?: number | null,
    options?: { yieldedNoSession?: boolean }
  ): void;
  pruneTo(currentPaths: string[]): void;
  flush(): void;
  size(): number;
  clear(): void;
  readonly persisted: boolean;
};

function parseSeenEntry(value: unknown): SeenEntry | null {
  const v = value as Partial<SeenEntry> | null;
  if (!v || typeof v.mtimeMs !== "number" || typeof v.size !== "number") {
    return null;
  }
  const entry: SeenEntry = { mtimeMs: v.mtimeMs, size: v.size };
  if (typeof v.extraMtimeMs === "number") {
    entry.extraMtimeMs = v.extraMtimeMs;
  }
  if (v.noSession === true) {
    entry.noSession = true;
  }
  if (typeof v.noSessionKey === "string") {
    entry.noSessionKey = v.noSessionKey;
  }
  return entry;
}

export function createCatchupCache(
  options: { store?: IngestStorePort; zeroSessionParseKey?: () => string } = {}
): CatchupCache {
  const store = options.store ?? null;
  const zeroSessionParseKey = options.zeroSessionParseKey ?? (() => "");

  const seen = new Map<string, SeenEntry>();
  let dirty = false;

  const hydrated = store?.hydrated ?? null;
  const entries =
    hydrated?.version === PERSIST_VERSION ? hydrated.entries : undefined;
  if (entries) {
    for (const [key, value] of Object.entries(entries)) {
      const entry = parseSeenEntry(value);
      if (entry) {
        seen.set(key, entry);
      }
    }
  }

  function isUnchanged(
    filePath: string,
    extraMtimeMs?: number | null
  ): {
    unchanged: boolean;
    stat: Stats | null;
    yieldedNoSession: boolean;
  } {
    let stat: Stats;
    try {
      stat = statSync(filePath);
    } catch {
      return { unchanged: false, stat: null, yieldedNoSession: false };
    }
    const cached = seen.get(filePath);
    if (
      cached &&
      cached.mtimeMs === stat.mtimeMs &&
      cached.size === stat.size
    ) {
      if (extraMtimeMs != null) {
        const cachedExtra = cached.extraMtimeMs ?? 0;
        if (extraMtimeMs !== cachedExtra) {
          return { unchanged: false, stat, yieldedNoSession: false };
        }
      }
      return {
        unchanged: true,
        stat,
        yieldedNoSession:
          cached.noSession === true &&
          (cached.noSessionKey ?? "") === zeroSessionParseKey(),
      };
    }
    return { unchanged: false, stat, yieldedNoSession: false };
  }

  function markSeenWith(
    filePath: string,
    stat: Stats | null,
    extraMtimeMs?: number | null,
    options?: { yieldedNoSession?: boolean }
  ): void {
    if (stat) {
      const entry: SeenEntry = { mtimeMs: stat.mtimeMs, size: stat.size };
      if (extraMtimeMs != null) {
        entry.extraMtimeMs = extraMtimeMs;
      }
      if (options?.yieldedNoSession === true) {
        entry.noSession = true;
        const key = zeroSessionParseKey();
        if (key !== "") {
          entry.noSessionKey = key;
        }
      }
      seen.set(filePath, entry);
      dirty = true;
    }
  }

  function markSeen(filePath: string): void {
    let stat: Stats;
    try {
      stat = statSync(filePath);
    } catch {
      return;
    }
    seen.set(filePath, { mtimeMs: stat.mtimeMs, size: stat.size });
    dirty = true;
  }

  function pruneTo(currentPaths: string[]): void {
    const keep = new Set(currentPaths);
    for (const key of seen.keys()) {
      if (!keep.has(key)) {
        seen.delete(key);
        dirty = true;
      }
    }
  }

  function flush(): void {
    if (!(store && dirty)) {
      return;
    }
    dirty = false;
    const snapshot: IngestStoreSnapshot = {
      version: PERSIST_VERSION,
      entries: {},
    };
    for (const [key, value] of seen) {
      snapshot.entries[key] = value;
    }
    try {
      store.save(snapshot).catch(() => {});
    } catch {}
  }

  function size(): number {
    return seen.size;
  }

  function clear(): void {
    if (seen.size > 0) {
      dirty = true;
    }
    seen.clear();
  }

  return {
    isUnchanged,
    markSeen,
    markSeenWith,
    pruneTo,
    flush,
    size,
    clear,
    persisted: store != null,
  };
}

export const CACHE_FLUSH_INTERVAL_MS = 10_000;

export function createPassSeenWriter(
  cache: CatchupCache,
  intervalMs: number = CACHE_FLUSH_INTERVAL_MS,
  now: () => number = Date.now
): {
  markSeen(
    filePath: string,
    stat: Stats | null,
    extraMtimeMs: number | null,
    options?: { yieldedNoSession?: boolean }
  ): void;
} {
  let lastFlushAt = now();
  return {
    markSeen(filePath, stat, extraMtimeMs, options): void {
      cache.markSeenWith(filePath, stat, extraMtimeMs, options);
      const at = now();
      if (at - lastFlushAt >= intervalMs) {
        lastFlushAt = at;
        cache.flush();
      }
    },
  };
}
