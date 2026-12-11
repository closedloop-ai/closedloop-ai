import type { SyncReason } from "@closedloop-ai/telemetry-contract/sync";
import { AgentSessionSyncMode } from "@repo/api/src/types/agent-session";
import { SessionLaneRun } from "../src/main/agent-sync/agent-session-lane-run.js";
import type { SessionFoldRunnerView } from "../src/main/agent-sync/agent-session-sync-fold-runners.js";
import {
  applyLaneStallFold,
  type LaneStallFoldDeps,
  SessionEnvironmentalDeferClass,
} from "../src/main/agent-sync/agent-session-sync-lane-stall-fold.js";

export const NOW_MS = Date.parse("2026-08-20T00:00:00.000Z");

export const ORIGIN_ISO = new Date(NOW_MS).toISOString();

export type DeadLetterCall = {
  id: string;
  recoverable: boolean;
  reason: string;
  attemptCount: number;
};

export type StallWrite = {
  id: string;
  attemptCount: number;
  nextAttemptAtMs: number;
  reason: string;
  laneStalledSince: string;
};

export type StallWriteBehaviour = {
  refuseFirst?: boolean;
  refuseAll?: boolean;
};

export type RecordingLaneStallDeps = {
  deps: LaneStallFoldDeps;
  cleared: string[];
  deadLettered: DeadLetterCall[];
  dequeued: string[];
  stallWrites: StallWrite[];
  committedStallWrites: StallWrite[];
  giveUpStamps: Array<{ gaveUpAtMs: number; reason: SyncReason }>;
  warnings: string[];
  infos: string[];
};

export function makeRecordingDeps(
  behaviour: StallWriteBehaviour = {}
): RecordingLaneStallDeps {
  const cleared: string[] = [];
  const deadLettered: DeadLetterCall[] = [];
  const dequeued: string[] = [];
  const stallWrites: StallWrite[] = [];
  const committedStallWrites: StallWrite[] = [];
  const giveUpStamps: Array<{ gaveUpAtMs: number; reason: SyncReason }> = [];
  const refusedOnce = new Set<string>();
  const warnings: string[] = [];
  const infos: string[] = [];
  const deps: LaneStallFoldDeps = {
    nextRetryAfterMs: new Map<string, number>(),
    clearFailureStateForId: (id) => cleared.push(id),
    markDeadLettered: (id, recoverable, reason, attemptCount) =>
      deadLettered.push({ id, recoverable, reason, attemptCount }),
    dequeue: (_syncMode, ids) => dequeued.push(...ids),
    recordOutboxStall: async (write) => {
      stallWrites.push(write);
      await new Promise((resolve) => setTimeout(resolve, 0));
      if (behaviour.refuseAll) {
        return false;
      }
      if (behaviour.refuseFirst && !refusedOnce.has(write.id)) {
        refusedOnce.add(write.id);
        return false;
      }
      committedStallWrites.push(write);
      return true;
    },
    noteLaneGiveUp: (gaveUpAtMs, reason) =>
      giveUpStamps.push({ gaveUpAtMs, reason }),
    queueSizes: () => ({ incremental: 0, backfill: 0, deadLettered: 0 }),
    logWarn: (message) => warnings.push(message),
    logInfo: (message) => infos.push(message),
    formatBytes: (bytes) => `${bytes} B`,
  };
  return {
    deps,
    cleared,
    deadLettered,
    dequeued,
    stallWrites,
    committedStallWrites,
    giveUpStamps,
    warnings,
    infos,
  };
}

export function foldRunnerViewStub(): SessionFoldRunnerView {
  return {
    sourceKey: () => "stub-source",
    laneRun: inertSessionLaneRun(),
    nextRetryAfterMs: new Map<string, number>(),
    rateLimitedCountById: new Map<string, number>(),
    timeoutCountById: new Map<string, number>(),
    unknownAckReasonCountById: new Map<string, number>(),
    ingestionFailedCountById: new Map<string, number>(),
    laneStalledSinceMsById: new Map<string, number>(),
    validationFailedCountById: new Map<string, number>(),
    chunkValidationCycleById: new Map<string, number>(),
    validationBisectIds: new Set<string>(),
    clearFailureStateForId: () => undefined,
    markDeadLettered: () => undefined,
    dequeue: () => undefined,
    recordOutboxRetry: () => undefined,
    recordOutboxStall: () => Promise.resolve(true),
    clearOutboxLaneStall: () => undefined,
    queueSizes: () => ({ incremental: 0, backfill: 0, deadLettered: 0 }),
    logWarn: () => undefined,
    logInfo: () => undefined,
  };
}

function inertSessionLaneRun(): SessionLaneRun {
  return new SessionLaneRun({
    readSourceKey: () => "stub-source",
    getSource: () => null,
    onWriteFailed: () => undefined,
    onRunDefect: () => undefined,
  });
}

export function foldOnce(
  deps: LaneStallFoldDeps,
  attemptsById: Map<string, number>,
  stalledSinceMsById: Map<string, number>,
  ids: string[] = ["s1"],
  deferClass: SessionEnvironmentalDeferClass = SessionEnvironmentalDeferClass.IngestionFailed,
  retryAfterMs?: number
): Promise<void> {
  return applyLaneStallFold(
    {
      ids,
      syncMode: AgentSessionSyncMode.Backfill,
      payloadBytes: 100,
      deferClass,
      attemptsById,
      stalledSinceMsById,
      retryAfterMs,
    },
    deps
  );
}
