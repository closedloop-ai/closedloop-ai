import type { SyncedAgentSession } from "@repo/api/src/types/agent-session";
import type { DataSyncLevel } from "@repo/api/src/types/data-sync-level";
import { ArtifactRefTargetKind } from "@repo/api/src/types/session-artifact-link";
import type { CollectBranchOwnerAssignments } from "@/app/branches/branch-owner-seed/branch-owner-seed";
import { isAttributionEvidenceReadOnForOrganization } from "@/lib/attribution-evidence-policy-feature";
import { persistSessionOperationEvidence } from "./attribution/persist-operation-evidence";
import type { AgentSessionUpsertTx, UpsertSessionsContext } from "./records";
import {
  emitSessionBranchDetailChanged,
  readSessionBranchIds,
} from "./session-branch-detail-signal";
import { recordSessionDefinitionWrites } from "./session-definition-writes";
import { captureCommittedSessionMetadata } from "./session-ingest-metadata-activity";
import { persistSessionSliceChildren } from "./session-slice-children";
import { writeSessionDetail } from "./session-slice-detail-write";
import {
  resolveRevisionAdmission,
  resolveSessionSliceGate,
} from "./session-slice-gating";
import {
  resolveSessionSliceIdentity,
  type StoredSessionDetail,
} from "./session-slice-identity";
import { persistSessionSliceLinks } from "./session-slice-links";
import type { UpsertSessionSliceResult } from "./session-slice-result";
import { normalizeTokenUsage } from "./synced-payload";

type UpsertSessionSliceInput = {
  collectAssigned?: CollectBranchOwnerAssignments;
  collectCreated?: (artifactId: string) => void;
  context: UpsertSessionsContext;
  dataSyncLevel: DataSyncLevel | undefined;
  includeFrustration: boolean;
  rowLevelAck: boolean;
  session: SyncedAgentSession;
  slugMap: Map<string, string>;
  syncTimestamp: Date;
};

export async function upsertSessionSlice(
  tx: AgentSessionUpsertTx,
  input: UpsertSessionSliceInput
): Promise<UpsertSessionSliceResult> {
  const {
    context,
    dataSyncLevel,
    includeFrustration,
    rowLevelAck,
    session,
    slugMap,
    syncTimestamp,
  } = input;
  const revisionAdmission = resolveRevisionAdmission(session);
  if (revisionAdmission.held) {
    return revisionAdmission.held;
  }
  const normalizedTokenUsage = normalizeTokenUsage(session.tokenUsageByModel);

  const identity = await resolveSessionSliceIdentity(tx, {
    computeTargetId: context.computeTargetId,
    organizationId: context.organizationId,
    session,
  });

  const gating = resolveSessionSliceGate({
    computeTargetId: context.computeTargetId,
    effectiveDataRevision: revisionAdmission.effectiveDataRevision,
    existing: identity.existing,
    organizationId: context.organizationId,
    rowLevelAck,
    session,
    syncTimestamp,
  });
  if (gating.refusal) {
    return gating.refusal;
  }
  const { gate } = gating;

  const detail = await writeSessionDetail(tx, {
    context,
    dataSyncLevel,
    gate,
    identity,
    includeFrustration,
    normalizedTokenUsage,
    session,
    syncTimestamp,
  });

  if (identity.existing?.artifactId !== detail.artifactId) {
    input.collectCreated?.(detail.artifactId);
  }
  const definitionWrites = await recordSessionDefinitionWrites(tx, {
    organizationId: context.organizationId,
    sessionId: detail.artifactId,
    definitionHashes: session.definitionWriteHashes,
    definitionWriteTimes: session.definitionWriteTimes,
    syncTimestamp,
  });

  const children = await persistSessionSliceChildren(tx, {
    artifactId: detail.artifactId,
    existing: identity.existing,
    guardedSessionEndedAt: detail.guardedSessionEndedAt,
    guardedStatus: gate.guardedStatus,
    normalizedTokenUsage,
    organizationId: context.organizationId,
    session,
    shouldReplace: gate.shouldReplace,
    shouldUpdateTokenEventCosts: gate.shouldUpdateTokenEventCosts,
  });
  const allocationDetailChanged = await changedAllocationDetail(tx, {
    organizationId: context.organizationId,
    artifactId: detail.artifactId,
    existing: identity.existing,
  });
  await captureCommittedSessionMetadata(
    tx,
    context.organizationId,
    detail.metadataSnapshot,
    detail.artifactId
  );

  const previousBranchIds = await readSessionBranchIds(
    tx,
    context.organizationId,
    detail.artifactId
  );
  const links = await persistSessionSliceLinks(tx, {
    collectAssigned: input.collectAssigned,
    artifactId: detail.artifactId,
    computeTargetId: context.computeTargetId,
    organizationId: context.organizationId,
    monitoredActivityHeldSince:
      identity.existing?.monitoredActivityHeldSince ?? null,
    monitoredActivityHoldPartRetained:
      identity.existing?.monitoredActivityHoldPartRetained ?? null,
    session,
    shouldUpdatePullRequestLinks: detail.shouldUpdatePullRequestLinks,
    shouldUpdateStorybookStoryLinks: gate.freshness.shouldUpdateGuardedColumns,
    slugMap,
    syncTimestamp,
  });
  const evidence = await persistSessionOperationEvidence(tx, {
    organizationId: context.organizationId,
    agentSessionId: detail.artifactId,
    evidence: session.operationEvidence,
    laterPage: session.operationEvidenceContinuation,
    chunk: session.chunk,
    fresh: gate.shouldUpdateTokenEventCosts,
  });
  const evidenceSnapshotWritten = evidence.snapshotWritten;
  const derivesImplementation =
    evidenceSnapshotWritten ||
    session.artifactRefs?.some(
      (ref) => ref.kind === ArtifactRefTargetKind.Branch
    ) === true;

  await emitSessionBranchDetailChanged(
    tx,
    context.organizationId,
    detail.artifactId,
    previousBranchIds
  );

  return {
    persisted: true,
    retryRequired: links.retryRequired,
    monitoredActivityOutcomeCounts: links.monitoredActivityOutcomeCounts,
    monitoredActivityCollisionReports: links.monitoredActivityCollisionReports,
    unmodelledStatus: gate.unmodelledStatus,
    droppedContradictorySessionEnd: detail.droppedContradictorySessionEnd,
    droppedImplausibleCreatedAt: detail.droppedImplausibleCreatedAt,
    droppedImplausibleDefinitionWriteTimes:
      definitionWrites.droppedImplausibleTimes,
    droppedMalformedDefinitionWriteHashes:
      definitionWrites.droppedMalformedHashes,
    droppedOverCapDefinitionWriteHashes: definitionWrites.droppedOverCapHashes,
    observedRepositoryFullNames: links.observedRepositoryFullNames,
    indexKeyProjections: detail.indexKeyProjections + links.indexKeyProjections,
    droppedOverflowUsageBuckets: links.droppedOverflowUsageBuckets,
    unstorableCounterFields: [
      ...detail.unstorableCounterFields,
      ...children.unstorableCounterFields,
    ],
    activityTilingSkipReason: children.activityTilingSkipReason,
    heldRevisionReason: null,
    ...(evidenceSnapshotWritten
      ? {
          evidenceLinksSessionId: detail.artifactId,
          evidenceBindingSessionIds: evidence.bindingChangedSessionIds,
        }
      : {}),
    ...(derivesImplementation
      ? { implementationEvidenceSessionId: detail.artifactId }
      : {}),
    ...(allocationDetailChanged
      ? { allocationProjectionSessionId: detail.artifactId }
      : {}),
  };
}

async function changedAllocationDetail(
  tx: AgentSessionUpsertTx,
  input: {
    organizationId: string;
    artifactId: string;
    existing: StoredSessionDetail | null;
  }
): Promise<boolean> {
  const { existing } = input;
  if (
    existing?.artifactId !== input.artifactId ||
    !isAttributionEvidenceReadOnForOrganization(input.organizationId)
  ) {
    return true;
  }
  const written = await tx.sessionDetail.findUnique({
    where: {
      artifactId: input.artifactId,
      artifact: { organizationId: input.organizationId },
    },
    select: { harness: true, sessionStartedAt: true, estimatedCost: true },
  });
  return (
    written === null ||
    written.harness !== existing.harness ||
    Number(written.sessionStartedAt) !== Number(existing.sessionStartedAt) ||
    String(written.estimatedCost) !== String(existing.estimatedCost)
  );
}
