import {
  SyncLane,
  SyncPayloadShaping,
  SyncReason,
} from "@closedloop-ai/telemetry-contract/sync";
import type { DesktopAgentSessionsAckReason } from "../cloud/cloud-protocol.js";
import { UNKNOWN_ACK_REASON } from "../cloud/cloud-protocol.js";
import type {
  DesktopSyncBatchOutcome,
  SessionSyncBatchEvent,
} from "../telemetry/app-otel-runtime.js";

export const SYNC_FAILURE_DIAGNOSTIC_SCHEMA = "sync.failure.v1" as const;

export const SYNC_FAILURE_DIAGNOSTIC_PREFIX = "sync-failure-diagnostic ";

export const MAX_DIAGNOSTIC_SESSION_IDS = 50;

export type SyncFailureOutcome =
  | typeof DesktopSyncBatchOutcome.Failure
  | typeof DesktopSyncBatchOutcome.DeadLetter;

export type SyncFailureDiagnostic = {
  schema: typeof SYNC_FAILURE_DIAGNOSTIC_SCHEMA;
  batchId: string;
  lane: SyncLane;
  outcome: SyncFailureOutcome;
  reason: SyncReason;
  payloadBytes: number;
  sessionCount: number;
  sessionIds: string[];
  sessionIdsOmitted?: number;
  payloadShaping: SyncPayloadShaping;
  chunkPosition?: SyncPayloadShaping;
  tilingStrippedSessionCount?: number;
  attempt?: number;
  latencyMs?: number;
  organizationId?: string;
};

export type BuildSyncFailureDiagnosticInput = {
  batchId: string;
  lane: SyncLane;
  outcome: SyncFailureOutcome;
  reason: SyncReason;
  payloadBytes: number;
  sessionIds: readonly string[];
  payloadShaping: SyncPayloadShaping;
  chunkPosition?: SyncPayloadShaping;
  tilingStrippedSessionCount?: number;
  attempt?: number;
  latencyMs?: number;
  organizationId?: string | null;
};

export function buildSyncFailureDiagnostic(
  input: BuildSyncFailureDiagnosticInput
): SyncFailureDiagnostic {
  const sessionIds = input.sessionIds.slice(0, MAX_DIAGNOSTIC_SESSION_IDS);
  const omitted = input.sessionIds.length - sessionIds.length;
  const tilingStripped = safeCount(input.tilingStrippedSessionCount ?? 0);
  return {
    schema: SYNC_FAILURE_DIAGNOSTIC_SCHEMA,
    batchId: input.batchId,
    lane: input.lane,
    outcome: input.outcome,
    reason: input.reason,
    payloadBytes: safeCount(input.payloadBytes),
    sessionCount: input.sessionIds.length,
    sessionIds,
    ...(omitted > 0 ? { sessionIdsOmitted: omitted } : {}),
    payloadShaping: input.payloadShaping,
    ...(input.chunkPosition === undefined ||
    input.chunkPosition === input.payloadShaping
      ? {}
      : { chunkPosition: input.chunkPosition }),
    ...(tilingStripped > 0
      ? { tilingStrippedSessionCount: tilingStripped }
      : {}),
    ...(input.attempt === undefined ? {} : { attempt: input.attempt }),
    ...(input.latencyMs === undefined
      ? {}
      : { latencyMs: safeCount(input.latencyMs) }),
    ...(input.organizationId ? { organizationId: input.organizationId } : {}),
  };
}

export function formatSyncFailureDiagnostic(
  diagnostic: SyncFailureDiagnostic
): string {
  return `${SYNC_FAILURE_DIAGNOSTIC_PREFIX}${JSON.stringify(diagnostic)}`;
}

export type SyncFailureBudgets = {
  ackTimeout: ReadonlyMap<string, number>;
  transportTimeout: ReadonlyMap<string, number>;
  rateLimited: ReadonlyMap<string, number>;
  ingestionFailed: ReadonlyMap<string, number>;
  validationFailed: ReadonlyMap<string, number>;
  ackOmitted: ReadonlyMap<string, number>;
  transportError: ReadonlyMap<string, number>;
};

const BUDGET_FOR_REASON: Record<SyncReason, keyof SyncFailureBudgets | null> = {
  [SyncReason.AckClearFailed]: null,
  [SyncReason.AckOmitted]: "ackOmitted",
  [SyncReason.AckTimeout]: "ackTimeout",
  [SyncReason.GenerationConflict]: null,
  [SyncReason.PartConflict]: null,
  [SyncReason.ProtocolUnsupported]: null,
  [SyncReason.RateLimited]: "rateLimited",
  [SyncReason.SessionMissing]: null,
  [SyncReason.SourceMissing]: null,
  [SyncReason.TransportTimeout]: "transportTimeout",
  [SyncReason.TransportUnavailable]: null,
  [SyncReason.IngestionFailed]: "ingestionFailed",
  [SyncReason.UploadConflict]: null,
  [SyncReason.ValidationFailed]: "validationFailed",
  [SyncReason.FeatureDisabled]: null,
  [SyncReason.LocallyOversized]: null,
  [SyncReason.TargetNotOwned]: null,
  [SyncReason.TransportError]: "transportError",
  [SyncReason.Unauthenticated]: null,
  [SyncReason.Unhydratable]: null,
  [SyncReason.LaneGaveUp]: null,
  [SyncReason.LocalReadFailed]: null,
};

export function budgetForSyncReason(
  reason: SyncReason,
  budgets: SyncFailureBudgets
): ReadonlyMap<string, number> | null {
  if (!Object.hasOwn(BUDGET_FOR_REASON, reason)) {
    return null;
  }
  const key = BUDGET_FOR_REASON[reason];
  return key ? budgets[key] : null;
}

export function highestFailureCount(
  ids: readonly string[],
  counter: ReadonlyMap<string, number> | null
): number {
  if (!counter) {
    return 0;
  }
  let highest = 0;
  for (const id of ids) {
    const count = counter.get(id) ?? 0;
    if (count > highest) {
      highest = count;
    }
  }
  return highest;
}

export function resolveFoldedAttempt(input: {
  before: number;
  after: number;
  deadLetteredThisAttempt: boolean;
}): number | undefined {
  const consumed = input.deadLetteredThisAttempt ? input.before + 1 : 0;
  const highest = Math.max(input.after, consumed);
  return highest > 0 ? highest : undefined;
}

export function resolveSyncPayloadShaping(input: {
  drainingPendingChunkTail: boolean;
  hasPinnedChunkTail: boolean;
  chunkTailDiscarded: boolean;
  activityTilingStripped: boolean;
}): SyncPayloadShaping {
  if (input.chunkTailDiscarded) {
    return SyncPayloadShaping.ChunkTailDiscarded;
  }
  if (input.activityTilingStripped) {
    return SyncPayloadShaping.TilingStripped;
  }
  return resolveChunkPayloadShaping(input);
}

export function resolveChunkPayloadShaping(input: {
  drainingPendingChunkTail: boolean;
  hasPinnedChunkTail: boolean;
  chunkTailDiscarded: boolean;
}): SyncPayloadShaping {
  if (input.chunkTailDiscarded) {
    return SyncPayloadShaping.ChunkTailDiscarded;
  }
  if (input.drainingPendingChunkTail) {
    return SyncPayloadShaping.ChunkedTail;
  }
  return input.hasPinnedChunkTail
    ? SyncPayloadShaping.ChunkedHead
    : SyncPayloadShaping.Whole;
}

export function resolveSyncPayloadShapingPair(input: {
  drainingPendingChunkTail: boolean;
  hasPinnedChunkTail: boolean;
  chunkTailDiscarded: boolean;
  activityTilingStripped: boolean;
}): {
  payloadShaping: SyncPayloadShaping;
  chunkPosition: SyncPayloadShaping;
} {
  return {
    payloadShaping: resolveSyncPayloadShaping(input),
    chunkPosition: resolveChunkPayloadShaping(input),
  };
}

export type SyncFailureReportDeps = {
  emitTelemetry?: (event: SessionSyncBatchEvent) => void;
  writeDurableRecord: (line: string) => void;
};

export type ReportSyncAttemptFailureInput = BuildSyncFailureDiagnosticInput;

export function reportSyncAttemptFailure(
  deps: SyncFailureReportDeps,
  input: ReportSyncAttemptFailureInput
): void {
  const diagnostic = buildSyncFailureDiagnostic(input);
  deps.writeDurableRecord(formatSyncFailureDiagnostic(diagnostic));
  deps.emitTelemetry?.({
    outcome: diagnostic.outcome,
    lane: diagnostic.lane,
    payloadBytes: diagnostic.payloadBytes,
    reason: diagnostic.reason,
    batchId: diagnostic.batchId,
    sessionCount: diagnostic.sessionCount,
    payloadShaping: diagnostic.payloadShaping,
    ...(diagnostic.tilingStrippedSessionCount === undefined
      ? {}
      : {
          tilingStrippedSessionCount: diagnostic.tilingStrippedSessionCount,
        }),
    ...(diagnostic.attempt === undefined
      ? {}
      : { attempt: diagnostic.attempt }),
    ...(diagnostic.latencyMs === undefined
      ? {}
      : { latencyMs: diagnostic.latencyMs }),
  });
}

function safeCount(value: number): number {
  return Number.isFinite(value) ? Math.max(0, value) : 0;
}

export type SessionMetadataAttemptFailureDeps = SyncFailureReportDeps & {
  getOrganizationId: () => string | undefined;
  failureCountFor: (reason: SyncReason, ids: readonly string[]) => number;
};

export function reportSessionMetadataAttemptFailure(
  deps: SessionMetadataAttemptFailureDeps,
  input: Omit<
    ReportSyncAttemptFailureInput,
    "lane" | "attempt" | "organizationId"
  > & {
    attemptBefore: number;
    deadLetteredThisAttempt: boolean;
  }
): void {
  const { attemptBefore, deadLetteredThisAttempt, ...record } = input;
  reportSyncAttemptFailure(
    {
      emitTelemetry: deps.emitTelemetry,
      writeDurableRecord: deps.writeDurableRecord,
    },
    {
      ...record,
      lane: SyncLane.SessionMetadata,
      attempt: resolveFoldedAttempt({
        before: attemptBefore,
        after: deps.failureCountFor(record.reason, record.sessionIds),
        deadLetteredThisAttempt,
      }),
      organizationId: deps.getOrganizationId(),
    }
  );
}

export function failureCountForReason(
  reason: SyncReason,
  ids: readonly string[],
  budgets: SyncFailureBudgets
): number {
  return highestFailureCount(ids, budgetForSyncReason(reason, budgets));
}

export function syncReasonForAckReason(
  reason: DesktopAgentSessionsAckReason | typeof UNKNOWN_ACK_REASON
): SyncReason {
  return reason === UNKNOWN_ACK_REASON ? SyncReason.IngestionFailed : reason;
}
