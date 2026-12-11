import {
  LaneGiveUpSource,
  SyncLane,
  type SyncReason,
} from "@closedloop-ai/telemetry-contract/sync";
import type { AgentSessionSyncMode } from "@repo/api/src/types/agent-session";
import {
  LANE_STALL_MAX_RETRY_MS,
  type LaneStallSchedule,
  laneStallDelayMs,
} from "../../shared/lane-stall-clock.js";
import {
  isSyncRetryBudgetSpent,
  SyncRetryBudgetKind,
} from "../../shared/sync-retry-budget.js";
import {
  DesktopAgentSessionsAckReason,
  UNKNOWN_ACK_REASON,
} from "../cloud/cloud-protocol.js";
import { laneGiveUpSourceFor } from "../sync/lane-run-policy.js";
import { reportSyncLaneGaveUp } from "../telemetry/sync-lane-give-up-telemetry.js";
import {
  MAX_TRACKED_LANE_STALLS,
  RATE_LIMIT_BACKOFF_MS,
  SESSION_LANE_STALL_CEILING_MS,
  SESSION_LANE_STALL_RETRY_MS,
} from "./agent-session-sync-backoff-policy.js";
import { syncReasonForAckReason } from "./sync-failure-diagnostic.js";

export const SessionEnvironmentalDeferClass = {
  AckTimeout: DesktopAgentSessionsAckReason.AckTimeout,
  IngestionFailed: DesktopAgentSessionsAckReason.IngestionFailed,
  RateLimited: DesktopAgentSessionsAckReason.RateLimited,
  UnknownAckReason: UNKNOWN_ACK_REASON,
} as const;

export type SessionEnvironmentalDeferClass =
  (typeof SessionEnvironmentalDeferClass)[keyof typeof SessionEnvironmentalDeferClass];

export type EnvironmentalDeferPolicy = {
  retryReason: DesktopAgentSessionsAckReason | typeof UNKNOWN_ACK_REASON;
  deadLetterReason: string;
  schedule: LaneStallSchedule;
  deferLabel: string;
};

const SESSION_ENVIRONMENTAL_FLOOR_SCHEDULE: LaneStallSchedule = {
  floorMs: RATE_LIMIT_BACKOFF_MS,
  maxRetryMs: LANE_STALL_MAX_RETRY_MS,
  ceilingMs: SESSION_LANE_STALL_CEILING_MS,
};

export const SESSION_ENVIRONMENTAL_DEFER_POLICY: Record<
  SessionEnvironmentalDeferClass,
  EnvironmentalDeferPolicy
> = {
  [SessionEnvironmentalDeferClass.IngestionFailed]: {
    retryReason: DesktopAgentSessionsAckReason.IngestionFailed,
    deadLetterReason: `${DesktopAgentSessionsAckReason.IngestionFailed}_lane_stalled`,
    schedule: {
      floorMs: SESSION_LANE_STALL_RETRY_MS,
      maxRetryMs: LANE_STALL_MAX_RETRY_MS,
      ceilingMs: SESSION_LANE_STALL_CEILING_MS,
    },
    deferLabel: "ingestion_failed (lane-wide server failure)",
  },
  [SessionEnvironmentalDeferClass.RateLimited]: {
    retryReason: DesktopAgentSessionsAckReason.RateLimited,
    deadLetterReason: `${DesktopAgentSessionsAckReason.RateLimited}_lane_stalled`,
    schedule: SESSION_ENVIRONMENTAL_FLOOR_SCHEDULE,
    deferLabel: "rate_limited (per-target server throttle)",
  },
  [SessionEnvironmentalDeferClass.AckTimeout]: {
    retryReason: DesktopAgentSessionsAckReason.AckTimeout,
    deadLetterReason: `${DesktopAgentSessionsAckReason.AckTimeout}_lane_stalled`,
    schedule: SESSION_ENVIRONMENTAL_FLOOR_SCHEDULE,
    deferLabel: "ack_timeout (intermediary 408)",
  },
  [SessionEnvironmentalDeferClass.UnknownAckReason]: {
    retryReason: UNKNOWN_ACK_REASON,
    deadLetterReason: `${UNKNOWN_ACK_REASON}_lane_stalled`,
    schedule: SESSION_ENVIRONMENTAL_FLOOR_SCHEDULE,
    deferLabel: "unrecognized ack reason (version skew)",
  },
};

export type LaneStallFoldConfig = {
  ids: string[];
  syncMode: AgentSessionSyncMode;
  payloadBytes: number;
  deferClass: SessionEnvironmentalDeferClass;
  attemptsById: Map<string, number>;
  stalledSinceMsById: Map<string, number>;
  retryAfterMs?: number;
};

export type OutboxStallWrite = {
  id: string;
  attemptCount: number;
  nextAttemptAtMs: number;
  reason: string;
  laneStalledSince: string;
};

type PendingStallWrite = {
  write: OutboxStallWrite;
  confirmed: Promise<boolean>;
};

export type LaneStallFoldDeps = {
  nextRetryAfterMs: Map<string, number>;
  clearFailureStateForId: (id: string) => void;
  markDeadLettered: (
    id: string,
    recoverable: boolean,
    reason: string,
    attemptCount: number
  ) => void;
  dequeue: (syncMode: AgentSessionSyncMode, ids: string[]) => void;
  recordOutboxStall: (input: OutboxStallWrite) => Promise<boolean>;
  noteLaneGiveUp: (gaveUpAtMs: number, reason: SyncReason) => void;
  queueSizes: () => {
    incremental: number;
    backfill: number;
    deadLettered: number;
  };
  logWarn: (message: string) => void;
  logInfo: (message: string) => void;
  formatBytes: (bytes: number) => string;
};

function stallWindowFor(
  id: string,
  stalledSinceMsById: Map<string, number>,
  nowMs: number
): { startedAtMs: number; elapsedMs: number } | null {
  const trackedStartMs = stalledSinceMsById.get(id);
  if (trackedStartMs !== undefined) {
    return { startedAtMs: trackedStartMs, elapsedMs: nowMs - trackedStartMs };
  }
  if (stalledSinceMsById.size >= MAX_TRACKED_LANE_STALLS) {
    return null;
  }
  stalledSinceMsById.set(id, nowMs);
  return { startedAtMs: nowMs, elapsedMs: 0 };
}

function foldOneId(
  id: string,
  config: LaneStallFoldConfig,
  deps: LaneStallFoldDeps,
  nowMs: number,
  pendingWrites: PendingStallWrite[]
): FoldOneIdOutcome {
  const { attemptsById, stalledSinceMsById } = config;
  const policy = SESSION_ENVIRONMENTAL_DEFER_POLICY[config.deferClass];
  const attemptCount = (attemptsById.get(id) ?? 0) + 1;
  const stallWindow = stallWindowFor(id, stalledSinceMsById, nowMs);
  if (stallWindow === null) {
    attemptsById.set(id, attemptCount);
    const untrackedDelayMs = laneStallDelayMs({
      stalledSinceMs: null,
      nowMs,
      schedule: policy.schedule,
      retryAfterMs: config.retryAfterMs,
    });
    deps.nextRetryAfterMs.set(id, nowMs + untrackedDelayMs);
    return { outcome: "untracked", deferredForMs: untrackedDelayMs };
  }
  const { startedAtMs } = stallWindow;
  const ceilingReached = isSyncRetryBudgetSpent(
    {
      kind: SyncRetryBudgetKind.WallClock,
      ceilingMs: SESSION_LANE_STALL_CEILING_MS,
    },
    { attemptCount, originMs: startedAtMs, nowMs }
  );
  if (ceilingReached) {
    deps.clearFailureStateForId(id);
    deps.markDeadLettered(id, true, policy.deadLetterReason, attemptCount);
    return { outcome: "deadLettered", deferredForMs: null };
  }
  attemptsById.set(id, attemptCount);
  const deferredForMs = laneStallDelayMs({
    stalledSinceMs: startedAtMs,
    nowMs,
    schedule: policy.schedule,
    retryAfterMs: config.retryAfterMs,
  });
  const nextAttemptAtMs = nowMs + deferredForMs;
  deps.nextRetryAfterMs.set(id, nextAttemptAtMs);
  const write: OutboxStallWrite = {
    id,
    attemptCount,
    nextAttemptAtMs,
    reason: policy.retryReason,
    laneStalledSince: new Date(startedAtMs).toISOString(),
  };
  pendingWrites.push({ write, confirmed: deps.recordOutboxStall(write) });
  return { outcome: "deferred", deferredForMs };
}

async function confirmStallClockWrites(
  pending: readonly PendingStallWrite[],
  deps: LaneStallFoldDeps
): Promise<void> {
  if (pending.length === 0) {
    return;
  }
  const landed = await Promise.all(
    pending.map(async (entry) => {
      if (await entry.confirmed) {
        return true;
      }
      return deps.recordOutboxStall(entry.write);
    })
  );
  const unconfirmed = pending
    .filter((_entry, index) => !landed[index])
    .map((entry) => entry.write.id);
  if (unconfirmed.length === 0) {
    return;
  }
  deps.logWarn(
    `the durable lane-stall clock did not commit for ${unconfirmed.length} session(s) even after a re-attempt; ` +
      `their ${Math.round(SESSION_LANE_STALL_CEILING_MS / 3_600_000)}h ceiling is in-memory only until a later defer lands, ` +
      `so a relaunch before then restarts it; ids: ${unconfirmed.join(", ")}`
  );
}

export async function applyLaneStallFold(
  config: LaneStallFoldConfig,
  deps: LaneStallFoldDeps
): Promise<void> {
  const { ids, syncMode, payloadBytes } = config;
  const policy = SESSION_ENVIRONMENTAL_DEFER_POLICY[config.deferClass];
  const nowMs = Date.now();
  const deadLettered: string[] = [];
  const deferred: string[] = [];
  const pendingWrites: PendingStallWrite[] = [];
  let untrackedCount = 0;
  let gaveUpAfterMs = 0;
  const deferredForMs: number[] = [];
  for (const id of ids) {
    const stalledSinceMs = config.stalledSinceMsById.get(id);
    const folded = foldOneId(id, config, deps, nowMs, pendingWrites);
    if (folded.outcome === "deadLettered") {
      deadLettered.push(id);
      if (stalledSinceMs !== undefined) {
        gaveUpAfterMs = Math.max(gaveUpAfterMs, nowMs - stalledSinceMs);
      }
      continue;
    }
    if (folded.outcome === "untracked") {
      untrackedCount += 1;
    }
    deferred.push(id);
    if (folded.deferredForMs !== null) {
      deferredForMs.push(folded.deferredForMs);
    }
  }
  const bytes = deps.formatBytes(payloadBytes);
  if (untrackedCount > 0) {
    deps.logWarn(
      `lane-stall clock map is at its ${MAX_TRACKED_LANE_STALLS}-session cap; ` +
        `${untrackedCount} session(s) in this batch defer WITHOUT a stall clock and cannot ` +
        "reach the 24h ceiling until a tracked run ends and frees a slot (their durable " +
        "lane_stalled_since is left untouched, not restarted)"
    );
  }
  if (deadLettered.length > 0) {
    deps.noteLaneGiveUp(nowMs, syncReasonForAckReason(policy.retryReason));
    deps.dequeue(syncMode, deadLettered);
    const sizes = deps.queueSizes();
    reportSyncLaneGaveUp({
      lane: SyncLane.SessionMetadata,
      reason: syncReasonForAckReason(policy.retryReason),
      source: laneGiveUpSourceFor(
        SyncLane.SessionMetadata,
        LaneGiveUpSource.RowCeiling
      ),
      stalledForMs: gaveUpAfterMs,
      itemsOwed: sizes.incremental + sizes.backfill,
      deadLetteredCount: deadLettered.length,
    });
    deps.logWarn(
      `dead-lettered ${deadLettered.length} agent session(s) after ${Math.round(SESSION_LANE_STALL_CEILING_MS / 3_600_000)}h ` +
        `of unbroken lane-wide ${policy.retryReason} rejections (payload ~${bytes}); ids: ${deadLettered.join(", ")}; ` +
        `remaining incremental=${sizes.incremental} backfill=${sizes.backfill} deadLettered=${sizes.deadLettered}`
    );
  }
  if (deferred.length > 0) {
    const oldestStallMs = deferred.reduce(
      (longest, id) =>
        Math.max(longest, nowMs - (config.stalledSinceMsById.get(id) ?? nowMs)),
      0
    );
    deps.logInfo(
      `agent-session batch (${syncMode}, ~${bytes}) ${policy.deferLabel}; ` +
        `deferring ${deferred.length} session(s) for ${formatDeferSpanSeconds(deferredForMs)} ` +
        `with retry budgets intact (stalled ${Math.round(oldestStallMs / 1000)}s of a ` +
        `${Math.round(SESSION_LANE_STALL_CEILING_MS / 1000)}s ceiling); batch left queued for retry`
    );
  }
  await confirmStallClockWrites(pendingWrites, deps);
}

type FoldOneIdOutcome = {
  outcome: "deadLettered" | "deferred" | "untracked";
  deferredForMs: number | null;
};

function formatDeferSpanSeconds(delaysMs: readonly number[]): string {
  if (delaysMs.length === 0) {
    return "0s";
  }
  let shortestMs = Number.POSITIVE_INFINITY;
  let longestMs = 0;
  for (const delayMs of delaysMs) {
    shortestMs = Math.min(shortestMs, delayMs);
    longestMs = Math.max(longestMs, delayMs);
  }
  const shortestSeconds = Math.round(shortestMs / 1000);
  const longestSeconds = Math.round(longestMs / 1000);
  if (shortestSeconds === longestSeconds) {
    return `${shortestSeconds}s`;
  }
  return `${shortestSeconds}-${longestSeconds}s`;
}
