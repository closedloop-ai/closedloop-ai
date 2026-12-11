import type {
  SyncedAgentSession,
  SyncedAgentSessionTokenUsage,
} from "@repo/api/src/types/agent-session";
import { ArtifactType } from "@repo/api/src/types/artifact";
import { SessionMetadataActivityField } from "@repo/api/src/types/artifact-activity";
import type { Priority } from "@repo/api/src/types/common";
import type { DataSyncLevel } from "@repo/api/src/types/data-sync-level";
import { TERMINAL_SESSION_STATUSES } from "@repo/api/src/types/session-status";
import { SlugPrefix } from "@repo/api/src/types/slug-prefix";
import { Prisma } from "@repo/database";
import { captureSystemSessionMetadataChange } from "@/lib/artifact-activity-recording";
import {
  countProjected,
  projectIndexKey,
  projectNullableIndexKey,
} from "@/lib/index-key-projection";
import { generateSlug } from "@/lib/slug-generator";
import { resolveActivityTilingStripPatch } from "./activity-tiling-strip";
import { normalizeNullableString, roundCost, toDate } from "./coercion";
import { repairCreateArmRace } from "./create-arm-race-repair";
import {
  resolveDegradedMetadataPersist,
  resolveWithheldMetadataKeys,
} from "./degraded-metadata-merge";
import {
  gateTokenRollupColumns,
  resolveGuardedTimestampPatch,
  resolveNameOverridePatch,
  resolvePriorityPatch,
  resolveStorableSessionEnd,
  resolveTokenRollupColumns,
} from "./field-regression-guards";
import { sanitizeMetadataForPersist } from "./metadata-sanitizer";
import {
  toNonNullAttributionPatch,
  toTraceDetailPatch,
} from "./persist-session-children";
import type { AgentSessionUpsertTx, UpsertSessionsContext } from "./records";
import {
  lowerSessionCreatedAt,
  resolveIncomingSessionCreatedAt,
} from "./session-created-at";
import {
  didRefusePayloadSessionEnd,
  resolveSessionEndWrites,
} from "./session-end-write-resolution";
import {
  type SessionMetadataWriteSnapshot,
  writeSessionArtifactMetadata,
} from "./session-ingest-metadata-activity";
import {
  toAuthoritativeCostPatch,
  toDataSyncLevelPatch,
  toIndexBoundAttributionColumns,
} from "./session-slice-detail-columns";
import type { SessionSliceGate } from "./session-slice-gating";
import type { SessionSliceIdentity } from "./session-slice-identity";
import { sumTokenUsage } from "./synced-payload";
import {
  resolveCreateArmDetail,
  resolvePersistableAgents,
} from "./upsert-arm-detail";

export type PersistedSessionDetail = {
  metadataSnapshot: SessionMetadataWriteSnapshot | null;
  artifactId: string;
  droppedContradictorySessionEnd: boolean;
  droppedImplausibleCreatedAt: boolean;
  guardedSessionEndedAt: Date | null;
  indexKeyProjections: number;
  shouldUpdatePullRequestLinks: boolean;
  unstorableCounterFields: string[];
};

export async function writeSessionDetail(
  tx: AgentSessionUpsertTx,
  input: Readonly<{
    context: UpsertSessionsContext;
    dataSyncLevel: DataSyncLevel | undefined;
    gate: SessionSliceGate;
    identity: SessionSliceIdentity;
    includeFrustration: boolean;
    normalizedTokenUsage: readonly SyncedAgentSessionTokenUsage[];
    session: SyncedAgentSession;
    syncTimestamp: Date;
  }>
): Promise<PersistedSessionDetail> {
  const { context, gate, normalizedTokenUsage, session, syncTimestamp } = input;
  const { existing, externalSessionIdKey } = input.identity;
  const shouldUpdateTokenEventCosts = gate.shouldUpdateTokenEventCosts;
  const tokenTotals = sumTokenUsage(normalizedTokenUsage);
  const incomingCreatedAt = resolveIncomingSessionCreatedAt(
    session.createdAt,
    syncTimestamp
  );
  const anyRowPriced = session.tokenUsageByModel.some(
    (row) => row.estimatedCostUsd !== undefined
  );
  const attributionColumns = toIndexBoundAttributionColumns(session);
  const sessionName =
    normalizeNullableString(session.name) ??
    `Session ${session.externalSessionId}`;

  const sanitizedAgents = resolvePersistableAgents(
    session,
    gate.shouldReplace,
    existing?.agents
  );

  const harnessKey = projectIndexKey(
    normalizeNullableString(session.harness) ?? "unknown"
  );
  const modelKey = projectNullableIndexKey(
    normalizeNullableString(session.model)
  );

  const incomingMetadata = sanitizeMetadataForPersist(session.metadata);
  const persistedMetadata = await resolveDegradedMetadataPersist(tx, {
    storedRowKey: existing
      ? {
          computeTargetId: context.computeTargetId,
          externalSessionId: externalSessionIdKey.value,
        }
      : null,
    withheldKeys: resolveWithheldMetadataKeys(session.metadataWithheldKeys),
    incoming: incomingMetadata,
  });

  const unstorableCounterFields: string[] = [];
  const detailData = {
    harness: harnessKey.value,
    cwd: normalizeNullableString(session.cwd),
    model: modelKey.value,
    ...(session.deviceTimeZone === undefined
      ? {}
      : { deviceTimeZone: normalizeNullableString(session.deviceTimeZone) }),
    ...(session.ownerBasis ? { ownerBasis: session.ownerBasis } : {}),
    ...toDataSyncLevelPatch(input.dataSyncLevel),
    ...(gate.shouldCommitRevision
      ? { dataRevision: gate.effectiveDataRevision }
      : {}),
    ...gate.pendingChunkPatch,
    ...resolveActivityTilingStripPatch(session, shouldUpdateTokenEventCosts),
    awaitingInputSince: TERMINAL_SESSION_STATUSES.has(gate.guardedStatus)
      ? null
      : gate.incomingAwaitingInputSince,
    agentCount: sanitizedAgents.length,
    ...toAuthoritativeCostPatch(session, {
      costUsd: existing?.authoritativeCostUsd,
      isFreshDelivery: shouldUpdateTokenEventCosts,
    }),
    metadata: persistedMetadata ?? Prisma.DbNull,
    agents: sanitizedAgents,
    lastSyncedAt: syncTimestamp,
    ...toTraceDetailPatch(session, {
      includeFrustration:
        input.includeFrustration && shouldUpdateTokenEventCosts,
      includeEndsWithError: shouldUpdateTokenEventCosts,
      includeTraceDurations: shouldUpdateTokenEventCosts,
      includePullRequests: gate.freshness.shouldUpdatePullRequestsBlob,
      storedPullRequests: existing?.pullRequests ?? null,
      unstorableCounterFields,
    }),
  };

  const createArmDetail = resolveCreateArmDetail({
    incomingRevision: gate.effectiveDataRevision,
    incomingStatus: gate.incomingStatus,
    incomingMetadata,
    persistedAgents: sanitizedAgents,
    rowLevelAck: gate.rowLevelAck,
    session,
    shouldReplace: gate.shouldReplace,
  });

  const payloadSessionEndedAt = toDate(session.endedAt);
  const storableSessionEndedAt = resolveStorableSessionEnd(
    payloadSessionEndedAt,
    syncTimestamp
  );
  const incomingTimestamps = {
    sessionStartedAt: new Date(session.startedAt),
    sessionUpdatedAt: gate.incomingSessionUpdatedAt,
    sessionEndedAt: storableSessionEndedAt,
  };
  const tokenRollupColumns = resolveTokenRollupColumns({
    hasTokenUsage: normalizedTokenUsage.length > 0,
    totals: tokenTotals,
    roundCost,
    metadata: persistedMetadata,
    existingTokenRollup: existing,
    anyRowPriced,
    hasStoredEstimatedCost: existing?.estimatedCost != null,
  });
  const resolvedTimestamps = existing
    ? resolveGuardedTimestampPatch(existing, incomingTimestamps, {
        repairImplausibleUpdatedAt: gate.freshness.didRepairPoisonedWatermark,
      })
    : incomingTimestamps;
  const sessionEndWrites = resolveSessionEndWrites({
    resolvedSessionEndedAt: resolvedTimestamps.sessionEndedAt,
    incomingSessionEndedAt: incomingTimestamps.sessionEndedAt,
    guardedStatus: gate.guardedStatus,
    incomingStatus: gate.incomingStatus,
  });
  const guardedTimestamps = {
    ...resolvedTimestamps,
    sessionEndedAt: sessionEndWrites.update,
  };
  const slug = existing
    ? undefined
    : await generateSlug(context.organizationId, SlugPrefix.Session);

  const metadataSnapshot = await writeSessionArtifactMetadata(tx, {
    organizationId: context.organizationId,
    artifactId: existing?.artifactId ?? null,
    status: gate.guardedStatus,
    name: sessionName,
  });

  const persisted = await tx.sessionDetail.upsert({
    where: {
      computeTargetId_externalSessionId: {
        computeTargetId: context.computeTargetId,
        externalSessionId: externalSessionIdKey.value,
      },
    },
    create: {
      artifact: {
        create: {
          organization: { connect: { id: context.organizationId } },
          type: ArtifactType.Session,
          name: sessionName,
          status: gate.incomingStatus,
          slug,
          createdBy: { connect: { id: context.userId } },
          assignee: { connect: { id: context.userId } },
          ...(incomingCreatedAt.createdAt
            ? { createdAt: incomingCreatedAt.createdAt }
            : {}),
        },
      },
      computeTarget: { connect: { id: context.computeTargetId } },
      organization: { connect: { id: context.organizationId } },
      externalSessionId: externalSessionIdKey.value,
      metadataActivityCoverageStartedAt: syncTimestamp,
      toolUseCount: 0,
      errorCount: 0,
      ...detailData,
      ...createArmDetail,
      ...incomingTimestamps,
      sessionEndedAt: sessionEndWrites.create,
      estimatedCost: null,
      ...gateTokenRollupColumns(
        tokenRollupColumns,
        shouldUpdateTokenEventCosts
      ),
      ...attributionColumns.columns,
      lastActivityAt: incomingTimestamps.sessionStartedAt,
    },
    update: {
      ...(metadataSnapshot === null
        ? {
            artifact: {
              update: {
                name: sessionName,
                status: gate.guardedStatus,
              },
            },
          }
        : {}),
      ...detailData,
      ...guardedTimestamps,
      ...gateTokenRollupColumns(
        tokenRollupColumns,
        shouldUpdateTokenEventCosts
      ),
      ...toNonNullAttributionPatch(attributionColumns.columns),
    },
    select: {
      artifactId: true,
      sessionEndedAt: true,
      nameOverride: true,
      artifact: { select: { createdAt: true } },
    },
  });

  const { shouldUpdatePullRequestLinks } = await repairCreateArmRace(tx, {
    organizationId: context.organizationId,
    existingArtifactId: existing?.artifactId ?? null,
    persistedArtifactId: persisted.artifactId,
    freshPullRequestLinks: gate.freshness.shouldUpdatePullRequestLinks,
  });

  await seedNameOverrideIfUnset(tx, {
    organizationId: context.organizationId,
    artifactId: persisted.artifactId,
    incoming: session.nameOverride,
    committed: persisted.nameOverride,
  });
  await seedPriorityIfUnset(
    tx,
    context.organizationId,
    persisted.artifactId,
    session.priority
  );
  await lowerSessionCreatedAt(tx, {
    organizationId: context.organizationId,
    artifactId: persisted.artifactId,
    incoming: incomingCreatedAt.createdAt,
    committed: persisted.artifact.createdAt,
  });

  return {
    metadataSnapshot,
    artifactId: persisted.artifactId,
    droppedContradictorySessionEnd: didRefusePayloadSessionEnd({
      payloadSessionEndedAt,
      storableSessionEndedAt,
      committedSessionEndedAt: persisted.sessionEndedAt,
    }),
    droppedImplausibleCreatedAt: incomingCreatedAt.dropped,
    guardedSessionEndedAt: guardedTimestamps.sessionEndedAt,
    indexKeyProjections: countProjected(
      externalSessionIdKey,
      harnessKey,
      modelKey,
      attributionColumns.repositoryFullNameKey
    ),
    shouldUpdatePullRequestLinks,
    unstorableCounterFields,
  };
}

async function seedNameOverrideIfUnset(
  tx: AgentSessionUpsertTx,
  row: Readonly<{
    organizationId: string;
    artifactId: string;
    incoming: string | null | undefined;
    committed: string | null;
  }>
): Promise<void> {
  const seed = resolveNameOverridePatch(row.incoming, row.committed);
  if (seed.nameOverride === undefined) {
    return;
  }
  const written = await tx.sessionDetail.updateMany({
    where: { artifactId: row.artifactId, nameOverride: null },
    data: seed,
  });
  if (written.count === 1) {
    await captureSystemSessionMetadataChange({
      tx,
      organizationId: row.organizationId,
      artifactId: row.artifactId,
      field: SessionMetadataActivityField.Name,
      before: null,
      after: seed.nameOverride,
    });
  }
}

async function seedPriorityIfUnset(
  tx: AgentSessionUpsertTx,
  organizationId: string,
  artifactId: string,
  incoming: Priority | null | undefined
): Promise<void> {
  const seed = resolvePriorityPatch(incoming);
  if (seed.priority === undefined) {
    return;
  }
  const written = await tx.artifact.updateMany({
    where: { id: artifactId, type: ArtifactType.Session, priority: null },
    data: seed,
  });
  if (written.count === 1) {
    await captureSystemSessionMetadataChange({
      tx,
      organizationId,
      artifactId,
      field: SessionMetadataActivityField.Priority,
      before: null,
      after: seed.priority,
    });
  }
}
