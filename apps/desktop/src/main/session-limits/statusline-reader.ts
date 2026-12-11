import { promises as fs } from "node:fs";
import { hasRenderableSessionLimit } from "../../shared/session-limits-channel.js";
import { gatewayLog } from "../logging/gateway-logger.js";
import { mapStatuslineSnapshotFile } from "./mappers.js";
import {
  SessionLimitSnapshotSource,
  type SessionLimitsSnapshotStore,
  sessionLimitsSnapshotStore,
} from "./snapshot-store.js";

const TAG = "session-limits-statusline-reader";

export const STATUSLINE_POLL_MS_DEFAULT = 5 * 60 * 1000;

export type StatuslineReaderDeps = {
  snapshotPath: () => string;
  store?: SessionLimitsSnapshotStore;
  now?: () => number;
  pollMs?: number;
  log?: (message: string) => void;
};

export type StatuslineReader = {
  readOnce: () => Promise<void>;
  start: () => void;
  stop: () => void;
};

function resolveFetchedAtMs(
  fileFetchedAt: unknown,
  mtimeMs: number,
  nowMs: number
): number {
  if (typeof fileFetchedAt === "string" && fileFetchedAt.length > 0) {
    const parsed = Date.parse(fileFetchedAt);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }
  if (Number.isFinite(mtimeMs) && mtimeMs > 0) {
    return mtimeMs;
  }
  return nowMs;
}

export function createStatuslineReader(
  deps: StatuslineReaderDeps
): StatuslineReader {
  const store = deps.store ?? sessionLimitsSnapshotStore;
  const now = deps.now ?? Date.now;
  const pollMs = deps.pollMs ?? STATUSLINE_POLL_MS_DEFAULT;
  const log = deps.log ?? ((message: string) => gatewayLog.warn(TAG, message));
  let interval: ReturnType<typeof setInterval> | null = null;

  async function readOnce(): Promise<void> {
    const filePath = deps.snapshotPath();
    let raw: string;
    let mtimeMs = 0;
    try {
      const [contents, stat] = await Promise.all([
        fs.readFile(filePath, "utf8"),
        fs.stat(filePath),
      ]);
      raw = contents;
      mtimeMs = stat.mtimeMs;
    } catch {
      return;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch (error) {
      log(
        `corrupt statusline snapshot ignored: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
      return;
    }
    try {
      const nowMs = now();
      const fetchedAtMs = resolveFetchedAtMs(
        (parsed as { fetchedAt?: unknown } | null)?.fetchedAt,
        mtimeMs,
        nowMs
      );
      const limits = mapStatuslineSnapshotFile(
        parsed,
        new Date(fetchedAtMs).toISOString()
      );
      if (!hasRenderableSessionLimit(limits)) {
        return;
      }
      store.record({
        source: SessionLimitSnapshotSource.Statusline,
        fetchedAtMs,
        limits,
      });
    } catch (error) {
      log(
        `statusline snapshot ingest skipped: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
    }
  }

  const tick = (): void => {
    readOnce().catch(() => {});
  };

  return {
    readOnce,
    start(): void {
      if (interval) {
        return;
      }
      tick();
      interval = setInterval(tick, pollMs);
      if (typeof interval === "object" && "unref" in interval) {
        interval.unref();
      }
    },
    stop(): void {
      if (interval) {
        clearInterval(interval);
        interval = null;
      }
    },
  };
}
