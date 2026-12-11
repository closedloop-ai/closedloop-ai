import { gatewayLog } from "../logging/gateway-logger.js";
import { reportMalformedOutboxClearCount } from "../telemetry/sync-outbox-clear-count-telemetry.js";
import { SessionLaneRun } from "./agent-session-lane-run.js";
import type { AcceptedAckDeps } from "./agent-session-sync-accepted-ack.js";
import type { AgentSessionSyncClass } from "./agent-session-sync-contract.js";
import type { SessionFoldRunnerView } from "./agent-session-sync-fold-runners.js";
import type { OutboxStallWrite } from "./agent-session-sync-lane-stall-fold.js";
import type {
  AgentSessionOutboxEntry,
  AgentSessionSyncSource,
} from "./agent-session-sync-source.js";
import {
  OutboxClearCountKind,
  type OutboxClearVerdict,
  readClearedRowCount,
} from "./outbox-clear-result.js";
import type { PriorityUploadClaim } from "./priority-upload-claims.js";
import { readDeadLetterReEnqueueConfirmation } from "./sync-source-reply-boundary.js";

const TAG = "agent-session-sync";

export type OutboxWriteTarget = {
  sourceKey: string | null;
  source: AgentSessionSyncSource | null;
};

function warnOutboxWriteFailure(message: string, error: unknown): void {
  gatewayLog.warn(
    TAG,
    `${message}: ${error instanceof Error ? error.message : String(error)}`
  );
}

export function recordOutboxEnqueue(
  target: OutboxWriteTarget,
  ids: string[],
  syncClass: AgentSessionSyncClass
): void {
  if (ids.length === 0) {
    return;
  }
  const { sourceKey, source } = target;
  if (!(sourceKey && source?.enqueueOutboxEntries)) {
    return;
  }
  const entries: AgentSessionOutboxEntry[] = ids.map((externalSessionId) => ({
    externalSessionId,
    syncClass,
  }));
  Promise.resolve(source.enqueueOutboxEntries(sourceKey, entries)).catch(
    (error) => {
      warnOutboxWriteFailure(
        `failed to record ${entries.length} outbox enqueue(s)`,
        error
      );
    }
  );
}

export async function clearOutboxOnAck(
  target: OutboxWriteTarget,
  ids: string[]
): Promise<OutboxClearVerdict> {
  if (ids.length === 0) {
    return { cleared: true, deletedRowCount: 0 };
  }
  const { sourceKey, source } = target;
  if (!(sourceKey && source?.clearOutboxEntries)) {
    return { cleared: true };
  }
  try {
    const reading = readClearedRowCount(
      await source.clearOutboxEntries(sourceKey, ids)
    );
    if (reading.kind === OutboxClearCountKind.Malformed) {
      warnUnbelievableClearCount(sourceKey, ids.length);
      reportMalformedOutboxClearCount();
    }
    return reading.kind === OutboxClearCountKind.Measured
      ? { cleared: true, deletedRowCount: reading.deletedRowCount }
      : { cleared: true };
  } catch (error) {
    warnOutboxWriteFailure(
      `failed to clear ${ids.length} acked outbox row(s)`,
      error
    );
    return { cleared: false };
  }
}

export function recordOutboxDeadLetter(
  target: OutboxWriteTarget,
  id: string,
  reason: string,
  attemptCount = 0,
  permanentAttemptCount: number | null = null,
  deadLetterRecoveryCount: number | null = null
): void {
  const { sourceKey, source } = target;
  if (!(sourceKey && source?.markOutboxDeadLettered)) {
    return;
  }
  Promise.resolve(
    source.markOutboxDeadLettered(
      sourceKey,
      id,
      reason,
      attemptCount,
      permanentAttemptCount,
      deadLetterRecoveryCount
    )
  ).catch((error) => {
    warnOutboxWriteFailure(
      `failed to mark outbox row ${id} dead-lettered`,
      error
    );
  });
}

export async function recordOutboxReEnqueue(
  target: OutboxWriteTarget,
  id: string
): Promise<boolean> {
  const { sourceKey, source } = target;
  if (!(sourceKey && source?.reEnqueueRecoveredDeadLetter)) {
    return true;
  }
  try {
    return readDeadLetterReEnqueueConfirmation(
      await source.reEnqueueRecoveredDeadLetter(sourceKey, id)
    );
  } catch (error) {
    warnOutboxWriteFailure(
      `failed to re-enqueue recovered outbox row ${id}`,
      error
    );
    return false;
  }
}

export function recordOutboxRetry(
  target: OutboxWriteTarget,
  id: string,
  attemptCount: number,
  nextAttemptAtMs: number,
  reason: string,
  laneStalledSince: string | null,
  permanentAttemptCount?: number | null
): void {
  const { sourceKey, source } = target;
  if (!(sourceKey && source?.recordOutboxRetry)) {
    return;
  }
  Promise.resolve(
    source.recordOutboxRetry(
      sourceKey,
      id,
      attemptCount,
      new Date(nextAttemptAtMs).toISOString(),
      reason,
      laneStalledSince,
      permanentAttemptCount
    )
  ).catch((error) => {
    warnOutboxWriteFailure(
      `failed to record outbox retry for row ${id}`,
      error
    );
  });
}

export async function recordOutboxStall(
  target: OutboxWriteTarget,
  write: OutboxStallWrite
): Promise<boolean> {
  const { sourceKey, source } = target;
  if (!(sourceKey && source?.recordOutboxRetry)) {
    return false;
  }
  try {
    await source.recordOutboxRetry(
      sourceKey,
      write.id,
      write.attemptCount,
      new Date(write.nextAttemptAtMs).toISOString(),
      write.reason,
      write.laneStalledSince
    );
    return true;
  } catch (error) {
    warnOutboxWriteFailure(
      `failed to record the durable lane-stall clock for row ${write.id}`,
      error
    );
    return false;
  }
}

export function recordOutboxWithheld(
  target: OutboxWriteTarget,
  ids: string[]
): void {
  if (ids.length === 0) {
    return;
  }
  const { sourceKey, source } = target;
  if (!(sourceKey && source?.markOutboxWithheld)) {
    return;
  }
  Promise.resolve(source.markOutboxWithheld(sourceKey, ids)).catch((error) => {
    warnOutboxWriteFailure(
      `failed to mark ${ids.length} outbox row(s) withheld`,
      error
    );
  });
}

export function recordOutboxRePend(
  target: OutboxWriteTarget,
  ids: string[]
): void {
  if (ids.length === 0) {
    return;
  }
  const { sourceKey, source } = target;
  if (!(sourceKey && source?.rePendWithheldOutbox)) {
    return;
  }
  Promise.resolve(source.rePendWithheldOutbox(sourceKey, ids)).catch(
    (error) => {
      warnOutboxWriteFailure(
        `failed to re-pend ${ids.length} withheld outbox row(s)`,
        error
      );
    }
  );
}

export async function recordActivityTilingDebt(
  target: OutboxWriteTarget,
  debt: { owed: readonly string[]; settled: readonly string[] }
): Promise<void> {
  const { source } = target;
  if (debt.settled.length > 0 && source?.settleActivityTilingDebt) {
    Promise.resolve(source.settleActivityTilingDebt([...debt.settled])).catch(
      (error) => {
        warnOutboxWriteFailure(
          `failed to settle ${debt.settled.length} activity-tiling debt(s)`,
          error
        );
      }
    );
  }
  if (!(debt.owed.length > 0 && source?.recordActivityTilingDebt)) {
    return;
  }
  try {
    await source.recordActivityTilingDebt([...debt.owed]);
  } catch (error) {
    warnOutboxWriteFailure(
      `failed to record ${debt.owed.length} owed activity tiling(s)`,
      error
    );
  }
}

export async function settleAckedPriorityUploads(
  target: OutboxWriteTarget,
  claims: readonly PriorityUploadClaim[]
): Promise<void> {
  const { source } = target;
  if (!(claims.length > 0 && source?.settlePriorityUploads)) {
    return;
  }
  try {
    await source.settlePriorityUploads([...claims]);
  } catch (error) {
    warnOutboxWriteFailure(
      `failed to settle ${claims.length} priority upload claim(s)`,
      error
    );
  }
}

export function repairOwedActivityTilings(
  target: OutboxWriteTarget,
  activityChunkingSupported: boolean
): void {
  const { source } = target;
  if (!(activityChunkingSupported && source?.requeueOwedActivityTilings)) {
    return;
  }
  Promise.resolve(source.requeueOwedActivityTilings()).catch((error) => {
    warnOutboxWriteFailure("failed to re-queue owed activity tiling(s)", error);
  });
}

export function clearOutboxLaneStall(
  target: OutboxWriteTarget,
  ids: string[]
): void {
  if (ids.length === 0) {
    return;
  }
  const { sourceKey, source } = target;
  if (!(sourceKey && source?.clearOutboxLaneStall)) {
    return;
  }
  Promise.resolve(source.clearOutboxLaneStall(sourceKey, ids)).catch(
    (error) => {
      warnOutboxWriteFailure(
        `failed to clear the lane-stall clock on ${ids.length} outbox row(s)`,
        error
      );
    }
  );
}

export type OutboxWriters = {
  enqueue(ids: string[], syncClass: AgentSessionSyncClass): void;
  clearOnAck(ids: string[]): Promise<OutboxClearVerdict>;
  deadLetter(
    id: string,
    reason: string,
    attemptCount?: number,
    permanentAttemptCount?: number | null,
    deadLetterRecoveryCount?: number | null
  ): void;
  reEnqueue(id: string): Promise<boolean>;
  retry(
    id: string,
    attemptCount: number,
    nextAttemptAtMs: number,
    reason: string,
    laneStalledSince: string | null,
    permanentAttemptCount?: number | null
  ): void;
  stall(write: OutboxStallWrite): Promise<boolean>;
  markWithheld(ids: string[]): void;
  rePend(ids: string[]): void;
  recordTilingDebt(debt: {
    owed: readonly string[];
    settled: readonly string[];
  }): Promise<void>;
  settlePriorityUploads(claims: readonly PriorityUploadClaim[]): Promise<void>;
  repairOwedTilings(activityChunkingSupported: boolean): void;
  clearLaneStall(ids: string[]): void;
  laneRun: SessionLaneRun;
  slices: OutboxWriterSlices;
};

export function createOutboxWriters(
  readTarget: () => OutboxWriteTarget
): OutboxWriters {
  let tilingRepairArmed = true;
  const laneRun = new SessionLaneRun({
    readSourceKey: () => readTarget().sourceKey,
    getSource: () => readTarget().source,
    onWriteFailed: (message) =>
      warnOutboxWriteFailure("failed to write the durable lane run", message),
    onRunDefect: (name, message) =>
      gatewayLog.warn(TAG, `lane run ${name}: ${message}`),
  });
  const writers: Omit<OutboxWriters, "slices"> = {
    laneRun,
    enqueue: (ids, syncClass) =>
      recordOutboxEnqueue(readTarget(), ids, syncClass),
    clearOnAck: (ids) => clearOutboxOnAck(readTarget(), ids),
    deadLetter: (
      id,
      reason,
      attemptCount = 0,
      permanentAttemptCount = null,
      deadLetterRecoveryCount = null
    ) =>
      recordOutboxDeadLetter(
        readTarget(),
        id,
        reason,
        attemptCount,
        permanentAttemptCount,
        deadLetterRecoveryCount
      ),
    reEnqueue: (id) => recordOutboxReEnqueue(readTarget(), id),
    retry: (
      id,
      attemptCount,
      nextAttemptAtMs,
      reason,
      laneStalledSince,
      permanentAttemptCount
    ) =>
      recordOutboxRetry(
        readTarget(),
        id,
        attemptCount,
        nextAttemptAtMs,
        reason,
        laneStalledSince,
        permanentAttemptCount
      ),
    stall: (write) => recordOutboxStall(readTarget(), write),
    markWithheld: (ids) => recordOutboxWithheld(readTarget(), ids),
    rePend: (ids) => recordOutboxRePend(readTarget(), ids),
    recordTilingDebt: (debt) => recordActivityTilingDebt(readTarget(), debt),
    settlePriorityUploads: (claims) =>
      settleAckedPriorityUploads(readTarget(), claims),
    repairOwedTilings: (activityChunkingSupported) => {
      if (!activityChunkingSupported) {
        tilingRepairArmed = true;
        return;
      }
      if (!tilingRepairArmed) {
        return;
      }
      tilingRepairArmed = false;
      repairOwedActivityTilings(readTarget(), activityChunkingSupported);
    },
    clearLaneStall: (ids) => clearOutboxLaneStall(readTarget(), ids),
  };
  return { ...writers, slices: buildOutboxWriterSlices(writers) };
}

function warnUnbelievableClearCount(sourceKey: string, idCount: number): void {
  gatewayLog.warn(
    TAG,
    `durable clear of ${idCount} acked outbox row(s) under ${sourceKey} reported an unbelievable deletedRowCount; the rows are gone and the count is omitted`
  );
}

export type OutboxWriterSlices = {
  folds: Pick<
    SessionFoldRunnerView,
    | "clearOutboxLaneStall"
    | "laneRun"
    | "recordOutboxRetry"
    | "recordOutboxStall"
  >;
  acceptedAck: Pick<
    AcceptedAckDeps,
    "clearOutboxDurably" | "recordTilingDebt" | "settlePriorityUploads"
  >;
};

function buildOutboxWriterSlices(
  writers: Omit<OutboxWriters, "slices">
): OutboxWriterSlices {
  return {
    folds: {
      recordOutboxRetry: (
        id,
        attemptCount,
        nextAttemptAt,
        reason,
        stalledSince,
        permanentAttemptCount
      ) =>
        writers.retry(
          id,
          attemptCount,
          nextAttemptAt,
          reason,
          stalledSince,
          permanentAttemptCount
        ),
      recordOutboxStall: (write) => writers.stall(write),
      clearOutboxLaneStall: (ids) => writers.clearLaneStall(ids),
      laneRun: writers.laneRun,
    },
    acceptedAck: {
      clearOutboxDurably: (ids) => writers.clearOnAck(ids),
      recordTilingDebt: (debt) => writers.recordTilingDebt(debt),
      settlePriorityUploads: (claims) => writers.settlePriorityUploads(claims),
    },
  };
}
