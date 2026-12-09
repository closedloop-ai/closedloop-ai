import type { AgentSessionSyncMode } from "@repo/api/src/types/agent-session";

export type BoundedFailureFoldConfig = {
  ids: string[];
  syncMode: AgentSessionSyncMode;
  payloadBytes: number;
  counter: Map<string, number>;
  maxConsecutive: number;
  reason: string;
  recoverable: boolean;
  backoffMs: number | null;
  recordOutboxOnDefer: boolean;
  countsToward?: boolean;
  deferLabel?: string;
};

export type BoundedFailureFoldDeps = {
  nextRetryAfterMs: Map<string, number>;
  clearFailureStateForId: (id: string) => void;
  markDeadLettered: (
    id: string,
    recoverable: boolean,
    reason: string,
    attemptCount?: number,
    permanentAttemptCount?: number | null
  ) => void;
  dequeue: (syncMode: AgentSessionSyncMode, ids: string[]) => void;
  recordOutboxRetry: (
    id: string,
    attemptCount: number,
    nextAttemptAt: number,
    reason: string,
    permanentAttemptCount?: number | null
  ) => void;
  queueSizes: () => {
    incremental: number;
    backfill: number;
    deadLettered: number;
  };
  logWarn: (message: string) => void;
  logInfo: (message: string) => void;
  formatBytes: (bytes: number) => string;
};

function foldOneId(
  id: string,
  config: BoundedFailureFoldConfig,
  deps: BoundedFailureFoldDeps,
  retryDeadline: number | null
): "deadLettered" | "deferred" {
  const {
    counter,
    maxConsecutive,
    reason,
    recoverable,
    recordOutboxOnDefer,
    countsToward = true,
  } = config;
  const count = countsToward
    ? (counter.get(id) ?? 0) + 1
    : (counter.get(id) ?? 0);
  if (countsToward && count >= maxConsecutive) {
    deps.clearFailureStateForId(id);
    deps.markDeadLettered(
      id,
      recoverable,
      reason,
      recordOutboxOnDefer ? count : 0,
      count
    );
    return "deadLettered";
  }
  if (countsToward) {
    counter.set(id, count);
  }
  if (retryDeadline !== null) {
    deps.nextRetryAfterMs.set(id, retryDeadline);
    if (recordOutboxOnDefer) {
      deps.recordOutboxRetry(
        id,
        count,
        retryDeadline,
        reason,
        countsToward ? count : null
      );
    }
  }
  return "deferred";
}

export function applyBoundedFailureFold(
  config: BoundedFailureFoldConfig,
  deps: BoundedFailureFoldDeps
): void {
  const { ids, syncMode, payloadBytes, backoffMs } = config;
  const deadLettered: string[] = [];
  const deferred: string[] = [];
  const retryDeadline = backoffMs === null ? null : Date.now() + backoffMs;
  for (const id of ids) {
    const outcome = foldOneId(id, config, deps, retryDeadline);
    (outcome === "deadLettered" ? deadLettered : deferred).push(id);
  }
  const bytes = deps.formatBytes(payloadBytes);
  if (deadLettered.length > 0) {
    deps.dequeue(syncMode, deadLettered);
    const sizes = deps.queueSizes();
    deps.logWarn(
      `dead-lettered ${deadLettered.length} agent session(s) after ${config.maxConsecutive} consecutive ${config.reason} rejections ` +
        `(payload ~${bytes}); ids: ${deadLettered.join(", ")}; ` +
        `remaining incremental=${sizes.incremental} backfill=${sizes.backfill} deadLettered=${sizes.deadLettered}`
    );
  }
  if (deferred.length > 0) {
    deps.logInfo(buildDeferLog(config, deferred, bytes));
  }
}

function buildDeferLog(
  config: BoundedFailureFoldConfig,
  deferred: string[],
  bytes: string
): string {
  const {
    counter,
    maxConsecutive,
    reason,
    backoffMs,
    syncMode,
    countsToward = true,
    deferLabel = reason,
  } = config;
  const attempt = counter.get(deferred[0]) ?? 0;
  const backoffSuffix =
    backoffMs === null ? "" : ` for ${Math.round(backoffMs / 1000)}s`;
  const attemptSuffix = countsToward
    ? ` (attempt ${attempt}/${maxConsecutive})`
    : "";
  return (
    `agent-session batch (${syncMode}, ~${bytes}) ${deferLabel}; ` +
    `deferring ${deferred.length} session(s)${backoffSuffix}${attemptSuffix}; batch left queued for retry`
  );
}
