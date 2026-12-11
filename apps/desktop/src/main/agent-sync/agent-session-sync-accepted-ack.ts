import {
  SyncPayloadShaping,
  SyncReason,
} from "@closedloop-ai/telemetry-contract/sync";
import type { AgentSessionSyncMode } from "@repo/api/src/types/agent-session";
import {
  DesktopSyncBatchOutcome,
  type SessionSyncBatchEvent,
} from "../telemetry/app-otel-runtime.js";
import {
  type FreshestSessionLagAnomaly,
  resolveFreshestSessionLagMs,
} from "./agent-session-freshness-lag.js";
import { reportUnsendableComponentUsage } from "./agent-session-payload-preparation.js";
import type { BoundedFailureFoldConfig } from "./agent-session-sync-ack-fold.js";
import {
  ACK_OMITTED_BACKOFF_MS,
  MAX_ACK_OMITTED_DEAD_LETTERS,
  MAX_CONSECUTIVE_ACK_OMITTED,
} from "./agent-session-sync-backoff-policy.js";
import type { UnsendableComponentUnits } from "./agent-session-sync-payload.js";
import type { OutboxClearVerdict } from "./outbox-clear-result.js";
import type { PriorityUploadClaim } from "./priority-upload-claims.js";

export type AcceptedAckInput = {
  syncMode: AgentSessionSyncMode;
  ids: string[];
  sessionCount: number;
  payloadBytes: number;
  latencyMs: number;
  hasMoreChunks: boolean;
  remainingChunks: number | null;
  acceptedSessionIds?: readonly string[];
  freshestUpdatedAtMs?: number | null;
  tilingStrippedSessionIds?: readonly string[];
  unsendableComponentUnits?: UnsendableComponentUnits;
  priorityUploadClaims?: readonly PriorityUploadClaim[];
};

export type SentBatchAttempt = {
  batchId: string;
  drainingPendingChunkTail: boolean;
  tilingStrippedSessionIds: readonly string[];
  freshestUpdatedAtMs: number | null;
  unsendableComponentUnits?: UnsendableComponentUnits;
  priorityUploadClaims: readonly PriorityUploadClaim[];
};

export function acceptedAckInput(source: {
  syncMode: AgentSessionSyncMode;
  ids: string[];
  sessionCount: number;
  payloadBytes: number;
  latencyMs: number;
  hasMoreChunks: boolean;
  pendingChunkCount: number | null;
  acceptedSessionIds?: readonly string[];
  attempt: Omit<SentBatchAttempt, "batchId" | "drainingPendingChunkTail">;
}): AcceptedAckInput {
  const { attempt, hasMoreChunks } = source;
  return {
    syncMode: source.syncMode,
    ids: source.ids,
    sessionCount: source.sessionCount,
    payloadBytes: source.payloadBytes,
    latencyMs: source.latencyMs,
    hasMoreChunks,
    remainingChunks: hasMoreChunks ? source.pendingChunkCount : null,
    ...(source.acceptedSessionIds
      ? { acceptedSessionIds: source.acceptedSessionIds }
      : {}),
    freshestUpdatedAtMs: attempt.freshestUpdatedAtMs,
    tilingStrippedSessionIds: attempt.tilingStrippedSessionIds,
    unsendableComponentUnits: attempt.unsendableComponentUnits,
    priorityUploadClaims: attempt.priorityUploadClaims,
  };
}

export type AcceptedAckRowState = {
  deadLetteredIds: Map<string, number>;
  timeoutCountById: Map<string, number>;
  rateLimitedCountById: Map<string, number>;
  unknownAckReasonCountById: Map<string, number>;
  ingestionFailedCountById: Map<string, number>;
  laneStalledSinceMsById: Map<string, number>;
  validationFailedCountById: Map<string, number>;
  ackOmittedCountById: Map<string, number>;
  validationBisectIds: Set<string>;
  transportErrorCountById: Map<string, number>;
  clearTransportTimeoutBudgetFor: (id: string) => void;
  nextRetryAfterMs: Map<string, number>;
  deadLetterCountById: Map<string, number>;
  chunkValidationCycleById: Map<string, number>;
  ackOmittedCycleById: Map<string, number>;
};

export type AcceptedAckDeps = {
  rowState: AcceptedAckRowState;
  clearOutboxDurably: (ids: string[]) => Promise<OutboxClearVerdict>;
  sourceStateGeneration: () => number;
  isStarted: () => boolean;
  isCurrentSourceIdentity: () => boolean;
  dequeue: (syncMode: AgentSessionSyncMode, ids: string[]) => void;
  clearLaneGiveUp: () => void;
  persistCursorIfCaughtUp: () => void;
  applyBoundedFold: (config: BoundedFailureFoldConfig) => void;
  deadLetteredCount: () => number;
  resetDeadLetterRevisitAfterDrainedAck: () => void;
  queueSizes: () => { incremental: number; backfill: number };
  discardPendingChunkTail: () => void;
  schedulePendingPartDrain: () => void;
  scheduleImmediateDrainIfReadyWorkRemains: () => void;
  emitTelemetry: (event: SessionSyncBatchEvent) => void;
  reportFreshnessAnomaly?: (anomaly: FreshestSessionLagAnomaly) => void;
  recordTilingDebt?: (debt: {
    owed: string[];
    settled: string[];
  }) => Promise<void>;
  settlePriorityUploads?: (
    claims: readonly PriorityUploadClaim[]
  ) => Promise<void>;
  logInfo: (message: string) => void;
  logError: (message: string) => void;
};

export async function processAcceptedAck(
  input: AcceptedAckInput,
  deps: AcceptedAckDeps
): Promise<void> {
  const { hasMoreChunks } = input;
  const spendBatchCost = createBatchCostLedger(input);
  const split = splitAckedIds(input);
  if (hasMoreChunks && split.omittedIds.length > 0) {
    abandonUnpersistedChunkTail(input, split, deps, spendBatchCost);
    return;
  }
  let deadLetteredOmitted = false;
  let durablyClearedRows: number | undefined;
  if (hasMoreChunks) {
    durablyClearedRows = 0;
  } else {
    const advance = await advanceOnDurableClear(
      input,
      split,
      deps,
      spendBatchCost
    );
    if (!advance.advanced) {
      return;
    }
    deadLetteredOmitted = advance.deadLetteredOmitted;
    durablyClearedRows = advance.durablyClearedRows;
  }
  deps.logInfo(formatAckLine(input, split, deadLetteredOmitted, deps));
  if (hasMoreChunks) {
    deps.schedulePendingPartDrain();
  } else {
    deps.scheduleImmediateDrainIfReadyWorkRemains();
  }
  if (split.ackedIds.length > 0) {
    deps.emitTelemetry({
      ...spendBatchCost(),
      outcome: DesktopSyncBatchOutcome.Success,
      ...resolveDeliveredStrip(input, split),
      ...(durablyClearedRows === undefined ? {} : { durablyClearedRows }),
      ...resolveDeliveredFreshness(input, split, deps),
    });
  }
}

type AckSplit = { ackedIds: string[]; omittedIds: string[] };

function splitAckedIds(input: AcceptedAckInput): AckSplit {
  if (!input.acceptedSessionIds) {
    return { ackedIds: input.ids, omittedIds: [] };
  }
  const accepted = new Set(input.acceptedSessionIds);
  return {
    ackedIds: input.ids.filter((id) => accepted.has(id)),
    omittedIds: input.ids.filter((id) => !accepted.has(id)),
  };
}

async function advanceOnDurableClear(
  input: AcceptedAckInput,
  split: AckSplit,
  deps: AcceptedAckDeps,
  spendBatchCost: BatchCostLedger
): Promise<{
  advanced: boolean;
  deadLetteredOmitted: boolean;
  durablyClearedRows?: number;
}> {
  const { syncMode } = input;
  const { ackedIds, omittedIds } = split;
  const generationAtAck = deps.sourceStateGeneration();
  await recordTilingDebtForDelivery(input, split, deps);
  await settlePriorityUploadsForDelivery(input, split, deps);
  reportUnsendableComponentUsageForDelivery(input, split);
  const clear = await deps.clearOutboxDurably(ackedIds);
  if (
    deps.sourceStateGeneration() !== generationAtAck ||
    !deps.isStarted() ||
    !deps.isCurrentSourceIdentity()
  ) {
    return { advanced: false, deadLetteredOmitted: false };
  }
  if (!clear.cleared) {
    deps.logError(
      `acked batch (${syncMode}, ${ackedIds.length} session(s)) could not durably clear its outbox rows; ` +
        "leaving rows queued for a deduped re-send and retrying the clear on the next ack"
    );
    deps.emitTelemetry({
      ...spendBatchCost(),
      outcome: DesktopSyncBatchOutcome.Failure,
      reason: SyncReason.AckClearFailed,
    });
    return { advanced: false, deadLetteredOmitted: false };
  }
  clearRowFailureState(deps.rowState, ackedIds);
  deps.clearLaneGiveUp();
  deps.dequeue(syncMode, ackedIds);
  deps.persistCursorIfCaughtUp();
  let deadLetteredOmitted = false;
  if (omittedIds.length > 0) {
    deadLetteredOmitted = foldOmittedRows(
      input,
      omittedIds,
      deps,
      ackedIds.length > 0 ? NO_BATCH_COST : spendBatchCost()
    );
  }
  if (ackedIds.length > 0 && !deadLetteredOmitted) {
    deps.resetDeadLetterRevisitAfterDrainedAck();
  }
  return {
    advanced: true,
    deadLetteredOmitted,
    ...(clear.deletedRowCount === undefined
      ? {}
      : { durablyClearedRows: clear.deletedRowCount }),
  };
}

function clearRowFailureState(
  rowState: AcceptedAckRowState,
  ackedIds: readonly string[]
): void {
  for (const id of ackedIds) {
    rowState.timeoutCountById.delete(id);
    rowState.rateLimitedCountById.delete(id);
    rowState.unknownAckReasonCountById.delete(id);
    rowState.ingestionFailedCountById.delete(id);
    rowState.laneStalledSinceMsById.delete(id);
    rowState.validationFailedCountById.delete(id);
    rowState.ackOmittedCountById.delete(id);
    rowState.validationBisectIds.delete(id);
    rowState.transportErrorCountById.delete(id);
    rowState.clearTransportTimeoutBudgetFor(id);
    rowState.nextRetryAfterMs.delete(id);
    rowState.deadLetterCountById.delete(id);
    rowState.chunkValidationCycleById.delete(id);
    rowState.ackOmittedCycleById.delete(id);
    rowState.deadLetteredIds.delete(id);
  }
}

function abandonUnpersistedChunkTail(
  input: AcceptedAckInput,
  split: AckSplit,
  deps: AcceptedAckDeps,
  spendBatchCost: BatchCostLedger
): void {
  deps.discardPendingChunkTail();
  deps.logError(
    `chunk for session ${split.omittedIds.join(", ")} (${input.syncMode}) was accepted but NOT persisted ` +
      `(absent from the row-level ack echo); discarding the remaining ${input.remainingChunks ?? 0} chunk(s) ` +
      "and leaving the session queued to re-prepare from chunk 0"
  );
  foldOmittedRows(input, split.omittedIds, deps, spendBatchCost());
}

function foldOmittedRows(
  input: AcceptedAckInput,
  omittedIds: string[],
  deps: AcceptedAckDeps,
  batchCost: BatchCost
): boolean {
  const deadLetteredBefore = deps.deadLetteredCount();
  const reDrivable: string[] = [];
  const terminal: string[] = [];
  for (const id of omittedIds) {
    const cycles = deps.rowState.ackOmittedCycleById.get(id) ?? 0;
    if (cycles < MAX_ACK_OMITTED_DEAD_LETTERS) {
      reDrivable.push(id);
    } else {
      terminal.push(id);
    }
  }
  for (const [ids, recoverable] of [
    [reDrivable, true],
    [terminal, false],
  ] as const) {
    if (ids.length === 0) {
      continue;
    }
    deps.applyBoundedFold({
      ids: [...ids],
      syncMode: input.syncMode,
      payloadBytes: input.payloadBytes,
      counter: deps.rowState.ackOmittedCountById,
      maxConsecutive: MAX_CONSECUTIVE_ACK_OMITTED,
      reason: SyncReason.AckOmitted,
      recoverable,
      backoffMs: ACK_OMITTED_BACKOFF_MS,
      recordOutboxOnDefer: true,
    });
  }
  const deadLetteredOmitted = deps.deadLetteredCount() > deadLetteredBefore;
  deps.emitTelemetry({
    ...batchCost,
    outcome: deadLetteredOmitted
      ? DesktopSyncBatchOutcome.DeadLetter
      : DesktopSyncBatchOutcome.Failure,
    reason: SyncReason.AckOmitted,
  });
  if (deadLetteredOmitted) {
    deps.persistCursorIfCaughtUp();
  }
  return deadLetteredOmitted;
}

function formatAckLine(
  input: AcceptedAckInput,
  split: AckSplit,
  deadLetteredOmitted: boolean,
  deps: AcceptedAckDeps
): string {
  const sizes = deps.queueSizes();
  const deadLettered = deps.deadLetteredCount();
  const deadLetterSuffix =
    deadLettered > 0 ? ` deadLettered=${deadLettered}` : "";
  const chunkSuffix = input.hasMoreChunks
    ? ` (chunk; ${input.remainingChunks} remaining)`
    : "";
  const syncedCount = input.hasMoreChunks
    ? input.sessionCount
    : split.ackedIds.length;
  const omittedDisposition = deadLetteredOmitted
    ? " (dead-lettered)"
    : " (deferred)";
  const omittedSuffix =
    split.omittedIds.length > 0
      ? ` ackOmitted=${split.omittedIds.length}${omittedDisposition}`
      : "";
  return `synced ${syncedCount} agent sessions (${input.syncMode})${chunkSuffix}; remaining incremental=${sizes.incremental} backfill=${sizes.backfill}${deadLetterSuffix}${omittedSuffix}`;
}

type BatchCost = { payloadBytes: number; latencyMs?: number };

const NO_BATCH_COST: BatchCost = { payloadBytes: 0 };

type BatchCostLedger = () => BatchCost;

function createBatchCostLedger(input: AcceptedAckInput): BatchCostLedger {
  let spent = false;
  return () => {
    if (spent) {
      return NO_BATCH_COST;
    }
    spent = true;
    return { payloadBytes: input.payloadBytes, latencyMs: input.latencyMs };
  };
}

function resolveDeliveredFreshness(
  input: AcceptedAckInput,
  split: AckSplit,
  deps: AcceptedAckDeps
): { freshestSessionLagMs?: number } {
  if (input.hasMoreChunks || split.omittedIds.length > 0) {
    return {};
  }
  const { lagMs, anomaly } = resolveFreshestSessionLagMs({
    freshestUpdatedAtMs: input.freshestUpdatedAtMs,
    confirmedAtMs: Date.now(),
  });
  if (anomaly) {
    deps.reportFreshnessAnomaly?.(anomaly);
  }
  return lagMs === null ? {} : { freshestSessionLagMs: lagMs };
}

function resolveDeliveredStrip(
  input: AcceptedAckInput,
  split: AckSplit
): {
  payloadShaping?: SyncPayloadShaping;
  tilingStrippedSessionCount?: number;
} {
  if (input.hasMoreChunks) {
    return {};
  }
  const stripped = new Set(input.tilingStrippedSessionIds ?? []);
  const count = split.ackedIds.filter((id) => stripped.has(id)).length;
  if (count === 0) {
    return {};
  }
  return {
    payloadShaping: SyncPayloadShaping.TilingStripped,
    tilingStrippedSessionCount: count,
  };
}

async function recordTilingDebtForDelivery(
  input: AcceptedAckInput,
  split: AckSplit,
  deps: AcceptedAckDeps
): Promise<void> {
  const stripped = input.tilingStrippedSessionIds;
  if (!(stripped && deps.recordTilingDebt)) {
    return;
  }
  const strippedSet = new Set(stripped);
  const owed: string[] = [];
  const settled: string[] = [];
  for (const id of split.ackedIds) {
    if (strippedSet.has(id)) {
      owed.push(id);
    } else {
      settled.push(id);
    }
  }
  if (owed.length > 0 || settled.length > 0) {
    await deps.recordTilingDebt({ owed, settled });
  }
}

function reportUnsendableComponentUsageForDelivery(
  input: AcceptedAckInput,
  split: AckSplit
): void {
  if (split.ackedIds.length === 0) {
    return;
  }
  reportUnsendableComponentUsage(input.unsendableComponentUnits);
}

async function settlePriorityUploadsForDelivery(
  input: AcceptedAckInput,
  split: AckSplit,
  deps: AcceptedAckDeps
): Promise<void> {
  if (!(input.priorityUploadClaims && deps.settlePriorityUploads)) {
    return;
  }
  const acked = new Set(split.ackedIds);
  const claims = input.priorityUploadClaims.filter((claim) =>
    acked.has(claim.sessionId)
  );
  if (claims.length > 0) {
    await deps.settlePriorityUploads(claims);
  }
}
