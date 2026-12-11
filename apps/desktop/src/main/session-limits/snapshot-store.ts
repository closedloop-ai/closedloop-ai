import type {
  SessionLimitSource,
  SessionLimitsSnapshot,
} from "../../shared/session-limits-channel.js";

export const SessionLimitSnapshotSource = {
  UsageApi: "usage_api",
  Statusline: "statusline",
} as const satisfies Record<string, SessionLimitSource>;
export type SessionLimitSnapshotSource = SessionLimitSource;

export type StoredSessionLimitSnapshot = {
  source: SessionLimitSnapshotSource;
  fetchedAtMs: number;
  limits: SessionLimitsSnapshot;
};

export const SESSION_LIMIT_STALE_AFTER_MS = 15 * 60 * 1000;

function freshestFromSource(
  snapshots: readonly StoredSessionLimitSnapshot[],
  source: SessionLimitSnapshotSource
): StoredSessionLimitSnapshot | null {
  let best: StoredSessionLimitSnapshot | null = null;
  for (const snapshot of snapshots) {
    if (snapshot.source !== source) {
      continue;
    }
    if (!best || snapshot.fetchedAtMs > best.fetchedAtMs) {
      best = snapshot;
    }
  }
  return best;
}

export function resolveSessionLimits(
  snapshots: readonly StoredSessionLimitSnapshot[],
  nowMs: number,
  staleAfterMs: number = SESSION_LIMIT_STALE_AFTER_MS
): SessionLimitsSnapshot | null {
  if (snapshots.length === 0) {
    return null;
  }
  const isFresh = (snapshot: StoredSessionLimitSnapshot): boolean =>
    nowMs - snapshot.fetchedAtMs <= staleAfterMs;

  const authoritative = freshestFromSource(
    snapshots,
    SessionLimitSnapshotSource.UsageApi
  );
  if (authoritative && isFresh(authoritative)) {
    return stampSource(authoritative);
  }
  const rich = freshestFromSource(
    snapshots,
    SessionLimitSnapshotSource.Statusline
  );
  if (rich && isFresh(rich)) {
    return stampSource(rich);
  }
  return null;
}

function stampSource(
  winner: StoredSessionLimitSnapshot
): SessionLimitsSnapshot {
  return { ...winner.limits, source: winner.source };
}

export class SessionLimitsSnapshotStore {
  readonly #bySource = new Map<
    SessionLimitSnapshotSource,
    StoredSessionLimitSnapshot
  >();

  record(snapshot: StoredSessionLimitSnapshot): void {
    const existing = this.#bySource.get(snapshot.source);
    if (!existing || snapshot.fetchedAtMs >= existing.fetchedAtMs) {
      this.#bySource.set(snapshot.source, snapshot);
    }
  }

  resolve(
    nowMs: number,
    staleAfterMs: number = SESSION_LIMIT_STALE_AFTER_MS
  ): SessionLimitsSnapshot | null {
    return resolveSessionLimits(
      [...this.#bySource.values()],
      nowMs,
      staleAfterMs
    );
  }

  clear(): void {
    this.#bySource.clear();
  }
}

export const sessionLimitsSnapshotStore = new SessionLimitsSnapshotStore();
