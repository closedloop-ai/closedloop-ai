import type { SyncedAgentSession } from "@repo/api/src/types/agent-session";
import { isBelowPgTimestampFloor } from "@repo/api/src/types/pg-timestamp-floor";
import {
  isRecognizedSessionStatus,
  LEGACY_WAITING_WIRE_STATUS,
  normalizeSessionStatus,
  type SessionStatus,
} from "@repo/api/src/types/session-status";
import { emitTelemetryMetric } from "@repo/observability/telemetry/metrics";
import {
  SessionTimestampField,
  SessionTimestampOutOfRangeError,
} from "@/lib/desktop-agent-sessions-errors";
import type { resolveChunkGating } from "./chunk-revision-gating";
import {
  resolveGuardedStatus,
  resolveSessionFreshnessGates,
} from "./field-regression-guards";
import { emptyMonitoredActivityOutcomeCounts } from "./monitored-session-activity-persistence";
import {
  type PendingChunkAckContractPatch,
  resolvePendingChunkAckContractPatch,
} from "./pending-chunk-ack-contract";
import { resolveSessionPullRequestEvidence } from "./persist-session-children";
import { resolveChunkGatingUnderHoldCeiling } from "./sequence-assembling-hold-ceiling";
import type { SessionSliceIdentity } from "./session-slice-identity";
import type { UpsertSessionSliceResult } from "./session-slice-result";
import { SessionSyncMetric } from "./session-sync-metrics";
import { resolveIngestAwaitingInputSince } from "./upsert-arm-detail";
import {
  resolveSessionWireDataRevisionDisposition,
  SessionGateHoldReason,
  type SessionHoldReason,
} from "./wire-data-revision";

export type SessionSliceGate = {
  effectiveDataRevision: number | null | undefined;
  freshness: ReturnType<typeof resolveSessionFreshnessGates>;
  guardedStatus: SessionStatus;
  incomingAwaitingInputSince: Date | null;
  incomingSessionUpdatedAt: Date;
  incomingStatus: SessionStatus;
  pendingChunkPatch: ReturnType<
    typeof resolveChunkGating
  >["pendingChunkPatch"] &
    PendingChunkAckContractPatch;
  rowLevelAck: boolean;
  shouldCommitRevision: boolean;
  shouldReplace: boolean;
  shouldUpdateTokenEventCosts: boolean;
  unmodelledStatus: UpsertSessionSliceResult["unmodelledStatus"];
};

type SessionSliceGateOutcome =
  | { refusal: UpsertSessionSliceResult; gate?: never }
  | { refusal?: never; gate: SessionSliceGate };

type RevisionAdmission =
  | { held: UpsertSessionSliceResult }
  | { held?: never; effectiveDataRevision: number | null | undefined };

export function resolveRevisionAdmission(
  session: SyncedAgentSession
): RevisionAdmission {
  const disposition = resolveSessionWireDataRevisionDisposition(session);
  if (disposition.kind !== "skip") {
    return { effectiveDataRevision: disposition.revision };
  }
  return {
    held: buildNoWriteSliceResult(
      resolveUnmodelledStatus(session.status),
      disposition.reason
    ),
  };
}

export function resolveSessionSliceGate(
  input: Readonly<{
    computeTargetId: string;
    effectiveDataRevision: number | null | undefined;
    existing: SessionSliceIdentity["existing"];
    organizationId: string;
    rowLevelAck: boolean;
    session: SyncedAgentSession;
    syncTimestamp: Date;
  }>
): SessionSliceGateOutcome {
  const { existing, session } = input;
  const incomingStatus = normalizeSessionStatus(session.status);
  const resolvedStatus = existing
    ? resolveGuardedStatus(existing.artifact?.status, incomingStatus)
    : incomingStatus;
  const guardedStatus = normalizeSessionStatus(resolvedStatus);
  const unmodelledStatus = resolveUnmodelledStatus(session.status);
  const incomingAwaitingInputSince = resolveIngestAwaitingInputSince(
    session,
    existing
  );

  const { decision, holdExpired } = resolveChunkGatingUnderHoldCeiling(
    {
      incomingRevision: input.effectiveDataRevision,
      chunk: session.chunk,
      existingRevision: existing?.dataRevision,
      existingPendingRevision: existing?.pendingChunkRevision,
      existingPendingTotal: existing?.pendingChunkTotal,
      existingPendingReceived: existing?.pendingChunkReceived,
      existingRevisionDiverged: existing?.dataRevisionDiverged,
    },
    {
      holdable: input.rowLevelAck,
      receivedAt: input.syncTimestamp,
      row: existing,
    }
  );
  const {
    shouldReplace,
    isForeignChunk,
    shouldCommitRevision,
    revisionlessMidSequence,
    pendingChunkPatch,
  } = decision;

  const gateRefusal = resolveGateRefusal({
    isForeignChunk,
    revisionlessMidSequence,
    rowLevelAck: input.rowLevelAck,
    unmodelledStatus,
  });
  if (gateRefusal) {
    return { refusal: gateRefusal };
  }

  assertStorableSessionTimestamps(session);
  if (holdExpired) {
    emitTelemetryMetric({
      metric: SessionSyncMetric.SequenceAssemblingHoldExpired,
      organizationId: input.organizationId,
      computeTargetId: input.computeTargetId,
      count: 1,
    });
  }

  const incomingSessionUpdatedAt = new Date(session.updatedAt);
  const {
    hasBlobEvidence,
    hasLinkEvidence,
    hasBlobWrite,
    hasLinkWrite,
    isPrListPageZero,
    isArtifactRefPage,
  } = resolveSessionPullRequestEvidence(session);
  const freshness = resolveSessionFreshnessGates({
    existingSessionUpdatedAt: existing?.sessionUpdatedAt ?? null,
    incomingSessionUpdatedAt,
    receivedAt: input.syncTimestamp,
    hasPullRequestBlobEvidence: hasBlobEvidence,
    hasPullRequestLinkEvidence: hasLinkEvidence,
    hasPullRequestBlobWrite: hasBlobWrite,
    hasPullRequestLinkWrite: hasLinkWrite,
    isPullRequestListPageZero: isPrListPageZero,
    isArtifactRefPage,
  });
  emitFreshnessGateDiagnostics(freshness, input);

  return {
    gate: {
      effectiveDataRevision: input.effectiveDataRevision,
      freshness,
      guardedStatus,
      incomingAwaitingInputSince,
      incomingSessionUpdatedAt,
      incomingStatus,
      pendingChunkPatch: {
        ...pendingChunkPatch,
        ...resolvePendingChunkAckContractPatch(
          pendingChunkPatch,
          input.rowLevelAck
        ),
      },
      rowLevelAck: input.rowLevelAck,
      shouldCommitRevision,
      shouldReplace,
      shouldUpdateTokenEventCosts: freshness.shouldUpdateGuardedColumns,
      unmodelledStatus,
    },
  };
}

function buildNoWriteSliceResult(
  unmodelledStatus: UpsertSessionSliceResult["unmodelledStatus"],
  heldRevisionReason: SessionHoldReason
): UpsertSessionSliceResult {
  return {
    persisted: false,
    retryRequired: false,
    monitoredActivityOutcomeCounts: emptyMonitoredActivityOutcomeCounts(),
    unmodelledStatus,
    droppedContradictorySessionEnd: false,
    observedRepositoryFullNames: [],
    indexKeyProjections: 0,
    droppedOverflowUsageBuckets: [],
    unstorableCounterFields: [],
    activityTilingSkipReason: null,
    heldRevisionReason,
  };
}

function resolveGateRefusal(input: {
  isForeignChunk: boolean;
  revisionlessMidSequence: boolean;
  rowLevelAck: boolean;
  unmodelledStatus: UpsertSessionSliceResult["unmodelledStatus"];
}): UpsertSessionSliceResult | null {
  if (input.isForeignChunk) {
    return buildNoWriteSliceResult(
      input.unmodelledStatus,
      SessionGateHoldReason.ForeignChunk
    );
  }
  if (input.revisionlessMidSequence && input.rowLevelAck) {
    return buildNoWriteSliceResult(
      input.unmodelledStatus,
      SessionGateHoldReason.SequenceAssembling
    );
  }
  return null;
}

function resolveUnmodelledStatus(status: string): string | null {
  if (status === LEGACY_WAITING_WIRE_STATUS) {
    return null;
  }
  return isRecognizedSessionStatus(status) ? null : status;
}

function assertStorableSessionTimestamps(session: SyncedAgentSession): void {
  for (const field of Object.values(SessionTimestampField)) {
    const value = session[field];
    if (isBelowPgTimestampFloor(Date.parse(value))) {
      throw new SessionTimestampOutOfRangeError(field, value);
    }
  }
}

function emitFreshnessGateDiagnostics(
  freshness: ReturnType<typeof resolveSessionFreshnessGates>,
  target: Readonly<{ computeTargetId: string; organizationId: string }>
): void {
  if (freshness.didRepairPoisonedWatermark) {
    emitTelemetryMetric({
      metric: SessionSyncMetric.PoisonedWatermarkRepaired,
      organizationId: target.organizationId,
      computeTargetId: target.computeTargetId,
      count: 1,
    });
  }
  if (freshness.didPreservePullRequestsOnTie) {
    emitTelemetryMetric({
      metric: SessionSyncMetric.PrStatePreservedOnTie,
      organizationId: target.organizationId,
      computeTargetId: target.computeTargetId,
      count: 1,
    });
  }
}
