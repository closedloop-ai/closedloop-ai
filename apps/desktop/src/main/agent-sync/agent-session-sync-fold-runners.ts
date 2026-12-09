import type { SyncReason } from "@closedloop-ai/telemetry-contract/sync";
import type { AgentSessionSyncMode } from "@repo/api/src/types/agent-session";
import {
  LaneEnvironmentalDeferGate,
  type LaneEnvironmentalDeferState,
} from "../sync/lane-environmental-defer.js";
import type { PersistedLaneRunRead } from "../sync/lane-run-policy.js";
import type { SessionLaneRun } from "./agent-session-lane-run.js";
import {
  applyBoundedFailureFold,
  type BoundedFailureFoldConfig,
  type BoundedFailureFoldDeps,
} from "./agent-session-sync-ack-fold.js";
import {
  MAX_TRACKED_LANE_STALLS,
  SESSION_LANE_STALL_CEILING_MS,
} from "./agent-session-sync-backoff-policy.js";
import {
  applyLaneStallFold,
  type LaneStallFoldDeps,
  type OutboxStallWrite,
  SessionEnvironmentalDeferClass,
} from "./agent-session-sync-lane-stall-fold.js";
import { formatBytes } from "./agent-session-sync-service-helpers.js";
import { splitAgentSessionSyncSourceKey } from "./agent-session-sync-source.js";
import type { ValidationFailureDeps } from "./agent-session-sync-validation-failure.js";

export type SessionFoldRunnerView = {
  sourceKey: () => string | null;
  laneRun: SessionLaneRun;
  nextRetryAfterMs: Map<string, number>;
  rateLimitedCountById: Map<string, number>;
  timeoutCountById: Map<string, number>;
  unknownAckReasonCountById: Map<string, number>;
  ingestionFailedCountById: Map<string, number>;
  laneStalledSinceMsById: Map<string, number>;
  validationFailedCountById: Map<string, number>;
  chunkValidationCycleById: Map<string, number>;
  validationBisectIds: Set<string>;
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
    nextAttemptAtMs: number,
    reason: string,
    laneStalledSince: string | null,
    permanentAttemptCount?: number | null
  ) => void;
  recordOutboxStall: (write: OutboxStallWrite) => Promise<boolean>;
  clearOutboxLaneStall: (ids: string[]) => void;
  queueSizes: () => {
    incremental: number;
    backfill: number;
    deadLettered: number;
  };
  logWarn: (message: string) => void;
  logInfo: (message: string) => void;
};

export type LaneStallFoldInput = {
  ids: string[];
  syncMode: AgentSessionSyncMode;
  payloadBytes: number;
  deferClass: SessionEnvironmentalDeferClass;
  retryAfterMs?: number;
};

export type SessionFoldRunners = {
  deferLaneEnvironmental: (
    ids: readonly string[],
    reason: SyncReason,
    retryAfterMs?: number
  ) => LaneEnvironmentalDeferState;
  heldEnvironmentally: () => boolean;
  noteLaneRecoverySignal: () => void;
  noteCredentialsRefreshed: () => void;
  adoptLaneRun: (persisted: PersistedLaneRunRead | null | undefined) => void;
  resetForIdentity: () => void;
  clearLaneGiveUp: () => void;
  applyBoundedFold: (config: BoundedFailureFoldConfig) => void;
  applyLaneStall: (input: LaneStallFoldInput) => Promise<void>;
  noteLaneAnswered: (ids: readonly string[]) => void;
  validationFailureDeps: () => ValidationFailureDeps;
};

function sharedFoldDeps(
  view: SessionFoldRunnerView
): Omit<BoundedFailureFoldDeps, "recordOutboxRetry"> {
  return {
    nextRetryAfterMs: view.nextRetryAfterMs,
    clearFailureStateForId: view.clearFailureStateForId,
    markDeadLettered: view.markDeadLettered,
    dequeue: view.dequeue,
    queueSizes: view.queueSizes,
    logWarn: view.logWarn,
    logInfo: view.logInfo,
    formatBytes,
  };
}

function boundedFoldDeps(view: SessionFoldRunnerView): BoundedFailureFoldDeps {
  return {
    ...sharedFoldDeps(view),
    recordOutboxRetry: (id, attemptCount, nextAttemptAt, reason) => {
      view.laneStalledSinceMsById.delete(id);
      view.recordOutboxRetry(
        id,
        attemptCount,
        nextAttemptAt,
        reason,
        null,
        attemptCount
      );
    },
  };
}

function laneStallFoldDeps(
  view: SessionFoldRunnerView,
  noteLaneGiveUp: (gaveUpAtMs: number, reason: SyncReason) => void
): LaneStallFoldDeps {
  return {
    ...sharedFoldDeps(view),
    markDeadLettered: (
      id,
      recoverable,
      reason,
      attemptCount,
      permanentAttemptCount = null
    ) =>
      view.markDeadLettered(
        id,
        recoverable,
        reason,
        attemptCount,
        permanentAttemptCount
      ),
    recordOutboxStall: (write) => view.recordOutboxStall(write),
    noteLaneGiveUp,
  };
}

export function createSessionFoldRunners(
  view: SessionFoldRunnerView
): SessionFoldRunners {
  const applyBoundedFold = (config: BoundedFailureFoldConfig): void => {
    applyBoundedFailureFold(config, boundedFoldDeps(view));
  };
  const environmentalGate = new LaneEnvironmentalDeferGate();
  const laneEnvironmentalDeferredIds = new Set<string>();
  let environmentalRunTargetId: string | null = null;
  let serverHoldUntilMs = 0;
  const liveEnvironmentalTargetId = (): string | null => {
    const liveSourceKey = view.sourceKey();
    if (liveSourceKey === null) {
      return null;
    }
    return (
      splitAgentSessionSyncSourceKey(liveSourceKey)?.computeTargetId ??
      liveSourceKey
    );
  };
  const clearLaneEnvironmentalDeferrals = (): void => {
    for (const id of laneEnvironmentalDeferredIds) {
      view.nextRetryAfterMs.delete(id);
    }
    laneEnvironmentalDeferredIds.clear();
    serverHoldUntilMs = 0;
  };
  const endEnvironmentalRun = (): void => {
    environmentalGate.reset();
    environmentalRunTargetId = null;
    clearLaneEnvironmentalDeferrals();
    view.laneRun.clearIdentity();
    view.laneStalledSinceMsById.clear();
  };
  const clearLaneGiveUp = (): void => {
    environmentalGate.noteLaneAnswered();
    environmentalRunTargetId = null;
    clearLaneEnvironmentalDeferrals();
    view.laneRun.clear();
  };
  return {
    applyBoundedFold,
    clearLaneGiveUp,
    deferLaneEnvironmental: (ids, reason, retryAfterMs) => {
      const nowMs = Date.now();
      environmentalRunTargetId = liveEnvironmentalTargetId();
      const state = environmentalGate.noteEnvironmentalFailure(
        nowMs,
        retryAfterMs
      );
      for (const id of ids) {
        view.nextRetryAfterMs.set(id, state.nextAttemptAtMs);
        if (laneEnvironmentalDeferredIds.size < MAX_TRACKED_LANE_STALLS) {
          laneEnvironmentalDeferredIds.add(id);
        }
      }
      view.laneRun.noteEnvironmentalOutcome(environmentalGate, state, reason);
      return state;
    },
    heldEnvironmentally: () => {
      const liveTargetId = liveEnvironmentalTargetId();
      if (
        environmentalRunTargetId !== null &&
        liveTargetId !== null &&
        environmentalRunTargetId !== liveTargetId
      ) {
        endEnvironmentalRun();
        return false;
      }
      if (environmentalRunTargetId === null && liveTargetId !== null) {
        environmentalRunTargetId = liveTargetId;
        environmentalGate.clearPacing();
        clearLaneEnvironmentalDeferrals();
      }
      const nowMs = Date.now();
      return (
        nowMs < serverHoldUntilMs ||
        environmentalGate.isDeferred(nowMs) ||
        environmentalGate.isGivenUp(nowMs)
      );
    },
    noteLaneRecoverySignal: () => {
      environmentalGate.noteRecoverySignal();
      environmentalGate.clearPacing();
      clearLaneEnvironmentalDeferrals();
    },
    noteCredentialsRefreshed: () => {
      environmentalGate.clearPacing();
      clearLaneEnvironmentalDeferrals();
    },
    adoptLaneRun: (persisted) => {
      environmentalRunTargetId = liveEnvironmentalTargetId();
      view.laneRun.adopt(environmentalGate, persisted, Date.now());
    },
    resetForIdentity: () => {
      const liveTargetId = liveEnvironmentalTargetId();
      if (
        environmentalRunTargetId === null ||
        liveTargetId === null ||
        environmentalRunTargetId !== liveTargetId
      ) {
        endEnvironmentalRun();
      }
      view.timeoutCountById.clear();
      view.rateLimitedCountById.clear();
      view.unknownAckReasonCountById.clear();
      view.ingestionFailedCountById.clear();
      view.validationFailedCountById.clear();
      view.chunkValidationCycleById.clear();
      view.validationBisectIds.clear();
      view.nextRetryAfterMs.clear();
    },
    validationFailureDeps: () => ({
      counter: view.validationFailedCountById,
      recoverableDeadLetterCountFor: (id) =>
        view.chunkValidationCycleById.get(id) ?? 0,
      markForBisection: (bisectIds, retryDeadlineMs) => {
        for (const id of bisectIds) {
          view.validationBisectIds.add(id);
          view.nextRetryAfterMs.set(id, retryDeadlineMs);
        }
      },
      clearBisectionFlag: (id) => view.validationBisectIds.delete(id),
      applyBoundedFold,
      logInfo: view.logInfo,
      formatBytes,
    }),
    applyLaneStall: (input) => {
      if (input.retryAfterMs !== undefined) {
        environmentalRunTargetId = liveEnvironmentalTargetId();
        serverHoldUntilMs = Math.max(
          serverHoldUntilMs,
          Date.now() +
            Math.min(
              Math.max(0, input.retryAfterMs),
              SESSION_LANE_STALL_CEILING_MS
            )
        );
      }
      return applyLaneStallFold(
        {
          ...input,
          attemptsById: environmentalTallyFor(input.deferClass, view),
          stalledSinceMsById: view.laneStalledSinceMsById,
        },
        laneStallFoldDeps(view, (gaveUpAtMs, reason) =>
          view.laneRun.noteRowCeilingGiveUp(
            environmentalGate,
            gaveUpAtMs,
            reason
          )
        )
      );
    },
    noteLaneAnswered: (ids) => {
      const stalled = ids.filter((id) =>
        view.laneStalledSinceMsById.delete(id)
      );
      view.clearOutboxLaneStall(stalled);
      clearLaneGiveUp();
    },
  };
}

function environmentalTallyFor(
  deferClass: SessionEnvironmentalDeferClass,
  view: SessionFoldRunnerView
): Map<string, number> {
  const tallies: Record<SessionEnvironmentalDeferClass, Map<string, number>> = {
    [SessionEnvironmentalDeferClass.IngestionFailed]:
      view.ingestionFailedCountById,
    [SessionEnvironmentalDeferClass.RateLimited]: view.rateLimitedCountById,
    [SessionEnvironmentalDeferClass.AckTimeout]: view.timeoutCountById,
    [SessionEnvironmentalDeferClass.UnknownAckReason]:
      view.unknownAckReasonCountById,
  };
  return tallies[deferClass];
}
