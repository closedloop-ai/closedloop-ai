import { SyncReason } from "@closedloop-ai/telemetry-contract/sync";
import { OutboxStatus } from "../../shared/sync-lane-contract.js";
import { UNKNOWN_ACK_REASON } from "../cloud/cloud-protocol.js";
import { MAX_TRACKED_LANE_STALLS } from "./agent-session-sync-backoff-policy.js";
import type { SessionOutboxEngineState } from "./agent-session-sync-source.js";
import { isValidationFailureReason } from "./agent-session-sync-validation-failure.js";
import { readPendingSessionOutboxEngineState } from "./sync-source-reply-boundary.js";

export type SessionOutboxEngineCounters = {
  ackOmitted: Map<string, number>;
  ackTimeout: Map<string, number>;
  ingestionFailed: Map<string, number>;
  rateLimited: Map<string, number>;
  unknownAckReason: Map<string, number>;
  validationFailed: Map<string, number>;
};

export function retryCounterMapForReason(
  reason: string | null,
  counters: SessionOutboxEngineCounters
): Map<string, number> | null {
  switch (reason) {
    case SyncReason.IngestionFailed:
      return counters.ingestionFailed;
    case SyncReason.RateLimited:
      return counters.rateLimited;
    case SyncReason.AckTimeout:
      return counters.ackTimeout;
    case UNKNOWN_ACK_REASON:
      return counters.unknownAckReason;
    case SyncReason.AckOmitted:
      return counters.ackOmitted;
    default:
      return isValidationFailureReason(reason)
        ? counters.validationFailed
        : null;
  }
}

export type SessionOutboxEngineHydrationTarget = {
  counters: SessionOutboxEngineCounters;
  nextRetryAfterMs: Map<string, number>;
  laneStalledSinceMsById: Map<string, number>;
  deadLetterRecoveryCountById: Map<string, number>;
  ackOmittedCycleById: Map<string, number>;
  deadLetteredIds: { has(id: string): boolean };
  logInfo: (message: string) => void;
  logWarn?: (message: string) => void;
  reportInvalidStallClock: (anomaly: LaneStallClockAnomaly) => void;
};

export function rehydrateSessionOutboxEngineState(
  rows: readonly SessionOutboxEngineState[],
  target: SessionOutboxEngineHydrationTarget
): number {
  let seeded = 0;
  for (const row of rows) {
    if (seedSessionOutboxEngineRow(row, target)) {
      seeded += 1;
    }
  }
  if (seeded > 0) {
    target.logInfo(
      `rehydrated durable outbox engine state for ${seeded} agent session(s) on resume`
    );
  }
  return seeded;
}

function seedSessionOutboxEngineRow(
  row: SessionOutboxEngineState,
  target: SessionOutboxEngineHydrationTarget
): boolean {
  const isDeadLetteredRow =
    row.status === OutboxStatus.DeadLettered ||
    target.deadLetteredIds.has(row.id);
  const recoveryCountSeeded = seedDeadLetterRecoveryCount(row, target);
  const ackOmittedCyclesSeeded = seedAckOmittedCycleCount(row, target);
  if (isDeadLetteredRow) {
    return recoveryCountSeeded || ackOmittedCyclesSeeded;
  }
  return [
    seedRetryBudget(row, target),
    recoveryCountSeeded,
    ackOmittedCyclesSeeded,
    seedStallClock(row, target),
  ].some(Boolean);
}

function seedRetryBudget(
  row: SessionOutboxEngineState,
  target: SessionOutboxEngineHydrationTarget
): boolean {
  const budgetAttemptCount = durableAttemptCount(row);
  if (budgetAttemptCount <= 0) {
    return false;
  }
  const counter = retryCounterMapForReason(row.lastError, target.counters);
  if (counter) {
    counter.set(row.id, budgetAttemptCount);
  }
  const deadlineMs = row.nextAttemptAt
    ? Date.parse(row.nextAttemptAt)
    : Number.NaN;
  if (Number.isFinite(deadlineMs)) {
    target.nextRetryAfterMs.set(row.id, deadlineMs);
  }
  return true;
}

function seedDeadLetterRecoveryCount(
  row: SessionOutboxEngineState,
  target: SessionOutboxEngineHydrationTarget
): boolean {
  if (row.deadLetterRecoveryCount <= 0) {
    return false;
  }
  target.deadLetterRecoveryCountById.set(row.id, row.deadLetterRecoveryCount);
  return true;
}

function durableAttemptCount(row: SessionOutboxEngineState): number {
  if (
    usesPermanentAttemptBudget(row.lastError) &&
    row.permanentAttemptCount > 0
  ) {
    return row.permanentAttemptCount;
  }
  return row.attemptCount;
}

function usesPermanentAttemptBudget(reason: string | null): boolean {
  return reason === SyncReason.AckOmitted || isValidationFailureReason(reason);
}

export const LaneStallClockAnomaly = {
  Unreadable: "unreadable",
  Future: "future",
} as const;

export type LaneStallClockAnomaly =
  (typeof LaneStallClockAnomaly)[keyof typeof LaneStallClockAnomaly];

function seedStallClock(
  row: SessionOutboxEngineState,
  target: SessionOutboxEngineHydrationTarget
): boolean {
  if (!row.laneStalledSince) {
    return false;
  }
  const stalledSinceMs = Date.parse(row.laneStalledSince);
  if (!Number.isFinite(stalledSinceMs)) {
    target.reportInvalidStallClock(LaneStallClockAnomaly.Unreadable);
    return false;
  }
  const nowMs = Date.now();
  if (stalledSinceMs > nowMs) {
    target.reportInvalidStallClock(LaneStallClockAnomaly.Future);
  }
  if (target.laneStalledSinceMsById.size >= MAX_TRACKED_LANE_STALLS) {
    return false;
  }
  target.laneStalledSinceMsById.set(row.id, Math.min(stalledSinceMs, nowMs));
  return true;
}

export async function resumeSessionOutboxEngineState(
  load: () => unknown,
  target: SessionOutboxEngineHydrationTarget,
  isCurrentSourceState: () => boolean
): Promise<OutboxResumeResult> {
  try {
    const rows = readPendingSessionOutboxEngineState(await load());
    if (!isCurrentSourceState()) {
      return { outcome: OutboxResumeOutcome.Discarded, seeded: 0 };
    }
    if (rows === undefined) {
      target.logWarn?.(
        "failed to load pending outbox retry state on resume: the reply could not be read"
      );
      return { outcome: OutboxResumeOutcome.ReadFailed, seeded: 0 };
    }
    return {
      outcome: OutboxResumeOutcome.Seeded,
      seeded: rehydrateSessionOutboxEngineState(rows, target),
    };
  } catch (error) {
    if (!isCurrentSourceState()) {
      return { outcome: OutboxResumeOutcome.Discarded, seeded: 0 };
    }
    target.logWarn?.(
      `failed to load pending outbox retry state on resume: ${error instanceof Error ? error.message : String(error)}`
    );
    return { outcome: OutboxResumeOutcome.ReadFailed, seeded: 0 };
  }
}

export const OutboxResumeOutcome = {
  Seeded: "seeded",
  Discarded: "discarded",
  ReadFailed: "read_failed",
} as const;

export type OutboxResumeOutcome =
  (typeof OutboxResumeOutcome)[keyof typeof OutboxResumeOutcome];

export type OutboxResumeResult = {
  outcome: OutboxResumeOutcome;
  seeded: number;
};

function seedAckOmittedCycleCount(
  row: SessionOutboxEngineState,
  target: SessionOutboxEngineHydrationTarget
): boolean {
  const cycles = row.ackOmittedCycleCount ?? 0;
  if (cycles <= 0) {
    return false;
  }
  target.ackOmittedCycleById.set(row.id, cycles);
  return true;
}
