import { ERROR_EVENT_TERMS } from "@repo/api/src/agent-session-events";
import type {
  SyncedAgentSession,
  SyncedAgentSessionTokenUsage,
} from "@repo/api/src/types/agent-session";
import {
  BranchParticipationKind,
  normalizeRepoFullName,
} from "@repo/api/src/types/branch";
import type { SyncedArtifactRef } from "@repo/api/src/types/session-artifact-link";
import {
  normalizeSessionStatus,
  type SessionStatus,
} from "@repo/api/src/types/session-status";
import { Prisma } from "@repo/database";
import { normalizeRepositoryIdentity } from "@repo/lib/sessions/repository-identity";
import { isStorableInt4Count } from "@/lib/int4-column-bounds";
import { persistSessionActivityMetrics } from "./activity-metrics-persistence";
import {
  type ActivityTilingSkipReason,
  type ActivityTilingSkipReport,
  persistSessionActivitySegments,
} from "./activity-segment-persistence";
import {
  isArtifactRefContinuationPart,
  isArtifactRefPagePart,
} from "./artifact-links/artifact-ref-pages";
import { collectBranchRefs } from "./artifact-links/ref-collection";
import {
  isPaginatedPrListPageZero,
  isPrRefContinuationPart,
} from "./artifact-links/session-pr-link-merge";
import { normalizeNullableString, roundCost, toDate } from "./coercion";
import { resolveGuardedStatus } from "./field-regression-guards";
import type { AgentSessionUpsertTx } from "./records";
import { persistSessionEventRows } from "./session-event-persistence";
import { resolvePullRequestsBlobPatchInput } from "./session-pull-requests-blob";
import {
  UNSTORABLE_ROLLUP_FIELD_PREFIX,
  UNSTORABLE_SESSION_DETAIL_FIELD_PREFIX,
} from "./session-sync-metrics";
import { persistSessionTokenEvents } from "./token-event-persistence";

export type PersistSessionChildrenResult = {
  lastActivityAt: Date | null;
  maxEventCreatedAt: Date | null;
  activityTilingPersisted: boolean;
  activityTilingSkipReason: ActivityTilingSkipReason | null;
  unstorableCounterFields: string[];
};

export async function persistSessionChildren(
  tx: AgentSessionUpsertTx,
  artifactId: string,
  organizationId: string,
  session: SyncedAgentSession,
  normalizedTokenUsage: readonly SyncedAgentSessionTokenUsage[],
  options: {
    guardedStatus: SessionStatus;
    shouldReplace: boolean;
    shouldUpdateTokenEventCosts: boolean;
  }
): Promise<PersistSessionChildrenResult> {
  const unstorableCounterFields: string[] = [];
  if (options.shouldReplace) {
    await tx.agentSessionEvent.deleteMany({
      where: {
        agentSessionId: artifactId,
        session: { artifact: { organizationId } },
      },
    });
  }

  await persistSessionEventRows(tx, artifactId, session.events);

  const errorFilter =
    ERROR_EVENT_TERMS.map((_, i) => `"event_type" ILIKE $${i + 2}`).join(
      " OR "
    ) || "FALSE";
  const countsOrgParam = ERROR_EVENT_TERMS.length + 2;
  const [counts] = await tx.$queryRawUnsafe<
    {
      toolUseCount: bigint;
      errorCount: bigint;
      maxEventCreatedAt: Date | null;
    }[]
  >(
    `SELECT
       COUNT(*) FILTER (
         WHERE "event_type" = 'tool_use'
            OR ("tool_name" IS NOT NULL AND "tool_name" <> '')
       ) AS "toolUseCount",
       COUNT(*) FILTER (WHERE ${errorFilter}) AS "errorCount",
       MAX("event_created_at") AS "maxEventCreatedAt"
     FROM "agent_session_events"
     WHERE "agent_session_id" = $1::uuid
       AND EXISTS (
         SELECT 1 FROM "artifacts"
          WHERE "artifacts"."id" = $1::uuid
            AND "artifacts"."organization_id" = $${countsOrgParam}::uuid
       )`,
    artifactId,
    ...ERROR_EVENT_TERMS.map((term) => `%${term}%`),
    organizationId
  );
  const totalToolUse = Number(counts?.toolUseCount ?? 0);
  const totalErrors = Number(counts?.errorCount ?? 0);
  const maxEventCreatedAt = counts?.maxEventCreatedAt ?? null;

  const startedAt = new Date(session.startedAt);
  const startedAtParam = Number.isNaN(startedAt.getTime()) ? null : startedAt;
  const [updatedDetail] = await tx.$queryRawUnsafe<
    { lastActivityAt: Date | null }[]
  >(
    `UPDATE "session_detail"
        SET "tool_use_count" = $2,
            "error_count" = $3,
            "last_activity_at" = GREATEST("last_activity_at", $4::timestamp, $5::timestamp)
       FROM "artifacts"
      WHERE "artifact_id" = $1::uuid
        AND "artifacts"."id" = "artifact_id"
        AND "artifacts"."organization_id" = $6::uuid
      RETURNING "last_activity_at" AS "lastActivityAt"`,
    artifactId,
    totalToolUse,
    totalErrors,
    startedAtParam,
    maxEventCreatedAt,
    organizationId
  );
  const lastActivityAt = updatedDetail?.lastActivityAt ?? null;

  if (normalizedTokenUsage.length > 0 && options.shouldUpdateTokenEventCosts) {
    await tx.agentSessionTokenUsage.deleteMany({
      where: {
        agentSessionId: artifactId,
        session: { artifact: { organizationId } },
      },
    });
    await tx.agentSessionTokenUsage.createMany({
      data: normalizedTokenUsage.map((row) => ({
        agentSessionId: artifactId,
        model: row.model,
        inputTokens: row.inputTokens,
        outputTokens: row.outputTokens,
        cacheReadTokens: row.cacheReadTokens,
        cacheWriteTokens: row.cacheWriteTokens,
        cacheWrite5mTokens: row.cacheWrite5mTokens ?? null,
        cacheWrite1hTokens: row.cacheWrite1hTokens ?? null,
        estimatedCost: roundCost(row.estimatedCostUsd ?? 0),
      })),
    });
  }

  await persistSessionTokenEvents(
    tx,
    artifactId,
    organizationId,
    session,
    options.shouldUpdateTokenEventCosts
  );
  await persistSessionAnalytics(
    tx,
    artifactId,
    session,
    options.shouldUpdateTokenEventCosts,
    options.guardedStatus,
    unstorableCounterFields
  );
  const activityTilingSkips: ActivityTilingSkipReport = {
    refusalReason: null,
  };
  const activityTilingPersisted = await persistSessionActivitySegments(
    tx,
    artifactId,
    organizationId,
    session,
    options.shouldReplace,
    activityTilingSkips
  );

  await persistSessionActivityMetrics(
    tx,
    artifactId,
    session,
    options.shouldUpdateTokenEventCosts
  );

  return {
    activityTilingPersisted,
    activityTilingSkipReason: activityTilingSkips.refusalReason,
    lastActivityAt,
    maxEventCreatedAt,
    unstorableCounterFields,
  };
}

const ROLLUP_INT4_COUNTERS: Record<
  | "humanTurns"
  | "agentTurns"
  | "eventCount"
  | "toolInvocations"
  | "errorEvents",
  true
> = {
  agentTurns: true,
  errorEvents: true,
  eventCount: true,
  humanTurns: true,
  toolInvocations: true,
};

const ROLLUP_COUNTER_FIELDS = Object.keys(ROLLUP_INT4_COUNTERS) as Array<
  keyof typeof ROLLUP_INT4_COUNTERS
>;

function isStorableRollupCounter(value: number): boolean {
  return isStorableInt4Count(value);
}

async function persistSessionAnalytics(
  tx: AgentSessionUpsertTx,
  artifactId: string,
  session: SyncedAgentSession,
  shouldUpdateCost: boolean,
  guardedStatus: SessionStatus,
  unstorableCounterFields?: string[]
): Promise<void> {
  const analytics = session.sessionAnalytics;
  if (!analytics) {
    return;
  }
  const unstorable = ROLLUP_COUNTER_FIELDS.filter(
    (field) => !isStorableRollupCounter(analytics[field])
  );
  const data = {
    startedAt: toDate(analytics.startedAt),
    startedDay: analytics.startedDay ?? null,
    status: analytics.status
      ? normalizeSessionStatus(
          resolveGuardedStatus(
            guardedStatus,
            normalizeSessionStatus(analytics.status)
          )
        )
      : null,
    harness: analytics.harness ?? null,
    isHuman: analytics.isHuman,
    humanTurns: analytics.humanTurns,
    agentTurns: analytics.agentTurns,
    eventCount: analytics.eventCount,
    toolInvocations: analytics.toolInvocations,
    errorEvents: analytics.errorEvents,
    inputTokens: analytics.inputTokens,
    outputTokens: analytics.outputTokens,
    cacheReadTokens: analytics.cacheReadTokens,
    cacheWriteTokens: analytics.cacheWriteTokens,
    estimatedCost: roundCost(analytics.estimatedCostUsd ?? 0),
    runtimeMs: analytics.runtimeMs ?? null,
    rollupUpdatedAt: toDate(analytics.updatedAt),
    lastSyncedAt: new Date(),
  };
  if (unstorable.length > 0) {
    unstorableCounterFields?.push(
      ...unstorable.map((field) => `${UNSTORABLE_ROLLUP_FIELD_PREFIX}${field}`)
    );
  } else {
    await tx.agentSessionUsageRollup.upsert({
      where: { artifactId },
      create: { artifactId, ...data },
      update: data,
      select: { artifactId: true },
    });
  }

  if (shouldUpdateCost && analytics.estimatedCostUsd !== undefined) {
    await tx.sessionDetail.update({
      where: { artifactId },
      data: {
        estimatedCost:
          analytics.estimatedCostUsd === null
            ? null
            : roundCost(analytics.estimatedCostUsd),
      },
      select: { artifactId: true },
    });
  }
}

type SessionAttributionColumns = {
  repositoryFullName: string | null;
  worktreePath: string | null;
};

type NullableJsonPatch =
  | Prisma.NullableJsonNullValueInput
  | Prisma.InputJsonValue;

type SessionTraceDetailPatch = {
  billingMode?: string | null;
  endsWithError?: boolean | null;
  pullRequests?: NullableJsonPatch;
  wallClock?: string | null;
  activeAgent?: string | null;
  waitingUser?: string | null;
  linesAdded?: number | null;
  linesRemoved?: number | null;
  filesChanged?: number | null;
  locSource?: string | null;
  branchLinesAdded?: number | null;
  branchLinesRemoved?: number | null;
  branchFilesChanged?: number | null;
  branchLocSource?: string | null;
  turns?: number | null;
  steeringEpisodes?: number | null;
  autonomy?: number | null;
  activityBuckets?: NullableJsonPatch;
  sessionSpan?: NullableJsonPatch;
  markers?: NullableJsonPatch;
  throttles?: NullableJsonPatch;
  tracePhaseSources?: NullableJsonPatch;
  throttleSources?: NullableJsonPatch;
  correctionSources?: NullableJsonPatch;
  phases?: NullableJsonPatch;
  phaseIterations?: NullableJsonPatch;
  phaseLoopbacks?: NullableJsonPatch;
  frustrationRaw?: number | null;
  frustrationScoreVersion?: number | null;
};

export function resolveRepositoryFromBranchRefs(
  artifactRefs: SyncedArtifactRef[] | undefined
): string | null {
  const branchRefs = collectBranchRefs(artifactRefs);
  if (branchRefs.length === 0) {
    return null;
  }
  let best: string | null = null;
  for (const ref of branchRefs) {
    if (
      !(
        ref.repositoryFullName &&
        normalizeRepositoryIdentity(ref.repositoryFullName)
      )
    ) {
      continue;
    }
    if (ref.branchParticipation === BranchParticipationKind.Wrote) {
      return normalizeRepoFullName(ref.repositoryFullName);
    }
    best ??= ref.repositoryFullName;
  }
  return best ? normalizeRepoFullName(best) : null;
}

export function toAttributionColumns(
  session: SyncedAgentSession
): SessionAttributionColumns {
  return {
    // ISS-14597: a later ref page holds a slice of the branch refs, and may
    // lack the `Wrote` ref page 0 chose from.
    repositoryFullName:
      normalizeNullableString(session.attribution?.repositoryFullName) ??
      (isArtifactRefContinuationPart(session)
        ? null
        : resolveRepositoryFromBranchRefs(session.artifactRefs)),
    worktreePath: normalizeNullableString(session.attribution?.worktreePath),
  };
}

export function toNullableJsonPatch(value: unknown): NullableJsonPatch {
  return value == null ? Prisma.DbNull : (value as Prisma.InputJsonValue);
}

export function toTraceDetailPatch(
  session: SyncedAgentSession,
  options?: {
    includeFrustration?: boolean;
    includeEndsWithError?: boolean;
    includeTraceDurations?: boolean;
    includePullRequests?: boolean;
    storedPullRequests?: Prisma.JsonValue;
    unstorableCounterFields?: string[];
  }
): SessionTraceDetailPatch {
  const patch: SessionTraceDetailPatch = {};
  setPatchValue(
    patch,
    "billingMode",
    session.billingMode,
    normalizeNullableString
  );
  if (options?.includeEndsWithError) {
    setPatchValue(
      patch,
      "endsWithError",
      session.endsWithError,
      identityPatchValue
    );
  }
  if (options?.includePullRequests) {
    setPatchValue(
      patch,
      "pullRequests",
      resolvePullRequestsBlobPatchInput(session, options.storedPullRequests),
      toNullableJsonPatch
    );
  }
  if (options?.includeTraceDurations !== false) {
    setPatchValue(
      patch,
      "wallClock",
      session.wallClock,
      normalizeNullableString
    );
    setPatchValue(
      patch,
      "activeAgent",
      session.activeAgent,
      normalizeNullableString
    );
    setPatchValue(
      patch,
      "waitingUser",
      session.waitingUser,
      normalizeNullableString
    );
  }
  setPatchValue(patch, "linesAdded", session.linesAdded, identityPatchValue);
  setPatchValue(
    patch,
    "linesRemoved",
    session.linesRemoved,
    identityPatchValue
  );
  setPatchValue(
    patch,
    "filesChanged",
    session.filesChanged,
    identityPatchValue
  );
  setPatchValue(
    patch,
    "locSource",
    resolveLocSourcePatch(session),
    identityPatchValue
  );
  applyBranchDiffStatsPatch(patch, session.branchDiffStats);
  setStorableCounterPatch(
    patch,
    "turns",
    session.turns,
    options?.unstorableCounterFields
  );
  setStorableCounterPatch(
    patch,
    "steeringEpisodes",
    session.steeringEpisodes,
    options?.unstorableCounterFields
  );
  setPatchValue(patch, "autonomy", session.autonomy, identityPatchValue);
  setPatchValue(
    patch,
    "activityBuckets",
    session.activityBuckets,
    toNullableJsonPatch
  );
  setPatchValue(patch, "sessionSpan", session.span, toNullableJsonPatch);
  setPatchValue(patch, "markers", session.markers, toNullableJsonPatch);
  setPatchValue(patch, "throttles", session.throttles, toNullableJsonPatch);
  setPatchValue(
    patch,
    "tracePhaseSources",
    session.tracePhaseSources,
    toNullableJsonPatch
  );
  setPatchValue(
    patch,
    "throttleSources",
    session.throttleSources,
    toNullableJsonPatch
  );
  setPatchValue(
    patch,
    "correctionSources",
    session.correctionSources,
    toNullableJsonPatch
  );
  setPatchValue(patch, "phases", session.phases, toNullableJsonPatch);
  setPatchValue(
    patch,
    "phaseIterations",
    session.phaseIterations,
    toNullableJsonPatch
  );
  setPatchValue(
    patch,
    "phaseLoopbacks",
    session.phaseLoopbacks,
    toNullableJsonPatch
  );
  if (options?.includeFrustration) {
    setPatchValue(
      patch,
      "frustrationRaw",
      session.frustrationRaw,
      identityPatchValue
    );
    setPatchValue(
      patch,
      "frustrationScoreVersion",
      session.frustrationScoreVersion,
      identityPatchValue
    );
  }
  return patch;
}

function resolveLocSourcePatch(
  session: SyncedAgentSession
): string | null | undefined {
  const hasLooseScalars =
    session.linesAdded !== undefined ||
    session.linesRemoved !== undefined ||
    session.filesChanged !== undefined;
  return hasLooseScalars ? null : undefined;
}

export function applyBranchDiffStatsPatch(
  patch: SessionTraceDetailPatch,
  branchDiffStats: SyncedAgentSession["branchDiffStats"]
): void {
  if (branchDiffStats === undefined) {
    return;
  }
  patch.branchLinesAdded = branchDiffStats?.linesAdded ?? null;
  patch.branchLinesRemoved = branchDiffStats?.linesRemoved ?? null;
  patch.branchFilesChanged = branchDiffStats?.filesChanged ?? null;
  patch.branchLocSource = branchDiffStats?.source ?? null;
}

function setPatchValue<T, TKey extends keyof SessionTraceDetailPatch>(
  patch: SessionTraceDetailPatch,
  key: TKey,
  value: T | undefined,
  mapValue: (value: T) => SessionTraceDetailPatch[TKey]
): void {
  if (value !== undefined) {
    patch[key] = mapValue(value);
  }
}

function identityPatchValue<T>(value: T): T {
  return value;
}

function setStorableCounterPatch(
  patch: SessionTraceDetailPatch,
  key: "turns" | "steeringEpisodes",
  value: number | null | undefined,
  unstorableFields?: string[]
): void {
  if (value === undefined) {
    return;
  }
  if (value === null) {
    patch[key] = null;
    return;
  }
  if (isStorableInt4Count(value)) {
    patch[key] = value;
    return;
  }
  unstorableFields?.push(`${UNSTORABLE_SESSION_DETAIL_FIELD_PREFIX}${key}`);
}

export function toNonNullAttributionPatch(
  columns: SessionAttributionColumns
): Partial<SessionAttributionColumns> {
  return Object.fromEntries(
    Object.entries(columns).filter(([, value]) => value !== null)
  );
}

export function resolveSessionPullRequestEvidence(
  session: SyncedAgentSession
): {
  hasBlobEvidence: boolean;
  hasLinkEvidence: boolean;
  hasBlobWrite: boolean;
  hasLinkWrite: boolean;
  isPrListPageZero: boolean;
  /** ISS-14597: a page of paged refs, which the link lane's tie admits. */
  isArtifactRefPage: boolean;
} {
  return {
    isPrListPageZero: isPaginatedPrListPageZero(session),
    isArtifactRefPage: isArtifactRefPagePart(session),
    hasBlobEvidence: (session.prs?.length ?? 0) > 0,
    hasLinkEvidence: (session.prRefs?.length ?? 0) > 0,
    hasBlobWrite:
      resolvePullRequestsBlobPatchInput(session, null) !== undefined,
    hasLinkWrite: isPrRefContinuationPart(session)
      ? (session.prRefs?.length ?? 0) > 0
      : session.prRefs !== undefined,
  };
}
