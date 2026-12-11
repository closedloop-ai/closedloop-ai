import { FRUSTRATION_SCORE_VERSION } from "@repo/api/src/frustration-score-contract";
import { BRANCH_NAME_MAX_LENGTH } from "@repo/api/src/types/artifact";
import type {
  LocalArtifactSessionUsage,
  SyncedArtifactRef,
  SyncedSessionPrRef,
} from "@repo/api/src/types/session-artifact-link";
import {
  ArtifactRefTargetKind,
  REPOSITORY_FULL_NAME_MAX_LENGTH,
  SYNCED_PR_HEAD_BRANCH_MAX_LENGTH,
} from "@repo/api/src/types/session-artifact-link";
import { SESSION_TRACE_SOURCE_LIMITS } from "@repo/lib/session-trace/derivation";
import { isMeteredApi } from "../../shared/billing-mode.js";
import {
  computeFrustrationRaw,
  deriveFrustrationInput,
} from "../../shared/frustration-score.js";
import type { SessionAttributionResolverCache } from "../agent-sync/agent-session-attribution.js";
import type {
  AgentSessionAnalyticsAgentTypeGroup,
  AgentSessionAnalyticsAggregate,
  AgentSessionAnalyticsToolGroup,
  AgentSessionCountFilters,
  AgentSessionUsageAggregate,
  AgentSessionUsageAggregateFilters,
  RepositoryScopedSessionIdsOptions,
  SessionListCursorPage,
  SessionListCursorPageRequest,
  SessionUpdateCursorRow,
} from "../agent-sync/agent-session-read-model.js";
import type {
  SyncedAgentSession,
  SyncedAgentSessionAttribution,
  SyncedAgentSessionTokenEvent,
  SyncedAgentSessionTokenUsage,
} from "../agent-sync/agent-session-sync-contract.js";
import type {
  AgentSessionSyncSource,
  SyncedSessionLoadOptions,
} from "../agent-sync/agent-session-sync-source.js";
import {
  resolveBillingModeForRow,
  resolveTokenUsageCostUsd,
} from "../agent-sync/agent-session-token-cost-resolution.js";
import {
  parseJsonObjectText,
  parseJsonValueText,
} from "../agent-sync/agent-sync-json-text.js";
import { createAttributionYieldCadence } from "../agent-sync/attribution-path-memo.js";
import {
  deriveSessionLastActivityAt,
  resolveSessionLastActivityAt,
} from "../agent-sync/session-date-window.js";
import { resolveBillingMode } from "../cost/billing-mode-detector.js";
import type { MeteredUsageRow } from "../cost/reconciliation-worker.js";
import { addStorageTokenCounts } from "../cost/token-counts.js";
import {
  buildArtifactSessionMarkers,
  mergeSessionMarkers,
} from "../session/session-artifact-markers.js";
import { LocalReadFailedRead } from "../telemetry/local-read-failed-diagnostics.js";
import { aggregateReadFailure } from "./aggregate-read-failure.js";
import {
  persistedBranchLinkSyncEvidence,
  persistedPullRequestLinkSyncEvidence,
} from "./branch-link-sync-evidence.js";
import {
  createComponentSyncReaders,
  selectComponentUsageRows,
} from "./component-sync-source.js";
import { buildSessionComponentUsageField } from "./component-usage-budget.js";
import { SESSION_STARTED_AT_BOUNDS_EXPR } from "./db-constants.js";
import {
  localTimeZone,
  tokenCountValue,
  toolInvocationPredicate,
} from "./db-helpers.js";
import { throwIfStoreReadCancelled } from "./db-host/store-read-cancellation.js";
import { yieldDbHostLoop } from "./db-host/yield-db-host-loop.js";
import type {
  SqliteAgentRow,
  SqliteArtifactLinkRow,
  SqliteComponentUsageRow,
  SqliteEventRow,
  SqlitePullRequestLifecycleRow,
  SqlitePullRequestRow,
  SqliteSessionAnalyticsRow,
  SqliteSessionRow,
  SqliteTokenEventRow,
  SqliteTokenUsageRow,
} from "./db-row-types.js";
import type {
  DesktopPrisma,
  DesktopPrismaReadClient,
} from "./prisma-client.js";
import {
  resolveAnalyticsRepositoryGroups,
  resolveRepositoryFullNameStoredFirst,
} from "./repository-facet.js";
import { countSqliteSessionsForFilters } from "./session-aggregate-filters.js";
import {
  ANALYTICS_EVENT_ERROR_PREDICATE,
  analyticsIsoMsExpr,
} from "./session-analytics-sql.js";
import { readSqliteSessionCompactFilterCapabilities } from "./session-compact-filter-capabilities.js";
import { createSessionDetailLinkReaders } from "./session-detail-link-reads.js";
import {
  groupRowsBySessionId,
  selectRowsByIds,
} from "./session-detail-mappers.js";
import { createSessionDetailReaders } from "./session-detail-reads.js";
import { createSessionEventPageReader } from "./session-event-page-read.js";
import {
  createSessionCursorRowReaders,
  listSqliteSessionCursorPage,
} from "./session-list-cursor-read.js";
import { createSessionListProjectionReaders } from "./session-list-projection-read.js";
import { createSessionLocCostReader } from "./session-loc-cost-read.js";
import { readNarrowedUsageRows } from "./session-narrowed-usage-query.js";
import { invalidSessionCostAggregateSql } from "./session-quality-sql.js";
import { listSqliteRepositoryScopedSessionIds } from "./session-repository-scoped-reads.js";
import {
  buildSessionTraceSyncFields,
  buildTraceTimelineRows,
  resolveTraceEndMs,
} from "./session-trace.js";
import { resolveArtifactLinkBranch } from "./session-trace-branch-resolution.js";
import type {
  UsageBoundsRow,
  UsageHarnessCountRow,
  UsageModelCountRow,
  UsageRepoCountRow,
  UsageTokenGroupRow,
  UsageUserCountRow,
} from "./session-usage-aggregate.js";
import { foldSqliteUsageAggregate } from "./session-usage-aggregate.js";
import { readResolvedUsageSnapshot } from "./session-usage-filter-resolution.js";
import { selectViewedSessionIds } from "./session-viewership-store.js";
import { assertValidSessionWorkOperands } from "./session-work-operand-validation.js";
import {
  persistResolvedRepoFullNames,
  type RepoFullNameWriteBack,
  resolveSyncAttributions,
} from "./sync-attribution-resolution.js";
import { createSyncBurndownReaders } from "./sync-burndown-store.js";
import { createSyncDeliveryStateDelegates } from "./sync-delivery-state-delegates.js";
import {
  type ActivitySegmentReadBounds,
  resolveEventRowFetchLimit,
  type SyncedSegmentQueryRow,
  selectBoundedActivitySegments,
  selectEventRows,
} from "./sync-source-bounded-reads.js";
import { persistLocalFrustration } from "./sync-source-frustration-writeback.js";
import {
  branchRefPriorityField,
  resolveLinkObservedAt,
} from "./sync-source-link-fields.js";
import { toArtifactRefRelation } from "./sync-source-link-relation.js";
import { attachOperationEvidence } from "./sync-source-operation-evidence.js";
import {
  indexActivityMetrics,
  readActivityMetrics,
  readArtifactLinkRows,
  readPullRequestLifecycleRows,
  readPullRequestRows,
  readSessionAnalyticsRows,
  type SqliteSessionActivityMetricsRow,
  syncedActivityMetricsField,
} from "./sync-source-rollup-reads.js";
import {
  groupSegmentsBySessionId,
  resolveSyncedSessionTiling,
} from "./sync-source-segment-rows.js";
import {
  mapSyncedSessionAnalytics,
  resolveSyncedSessionCostUsd,
} from "./sync-source-session-analytics.js";
import {
  authoritativeCostPatch,
  componentInvocationCountPatch,
} from "./sync-source-session-patches.js";
import {
  findSqliteExistingSessionIds,
  findSqliteLocallyOversizedSessions,
  selectSessionRows,
  sqliteFlagToNullableBoolean,
  toSyncedSessionSyncHead,
} from "./sync-source-session-rows.js";
import {
  selectInvocationCountRows,
  selectTokenUsageRows,
} from "./sync-source-usage-rows.js";
import { storedCommitArtifactRefs } from "./synced-commit-ref.js";
import {
  monitoredActivityOnlyRefsFromMetadata,
  monitoredSessionActivityFromEvidence,
  withoutMonitoredActivityOnlyMetadata,
} from "./synced-monitored-session-activity.js";
import {
  boundedWireString,
  buildPullRequestArtifactRefFacts,
  buildSyncedSessionPrRef,
} from "./synced-pull-request-ref.js";
import {
  chunkIds,
  planSyncedSessionHydration,
  SYNCED_SESSION_HYDRATE_CHUNK_SIZE,
} from "./synced-session-hydration-plan.js";
import { buildStorybookStoryArtifactRefs } from "./synced-storybook-story-ref.js";
import { selectTokenEventRows } from "./token-event-columns.js";
import { mapSyncedTokenEvent } from "./token-event-sync.js";
import { mapTraceTokenEvents } from "./trace-token-event-mapper.js";

export function createSqliteSessionSyncSource(
  prisma: DesktopPrisma,

  log: (message: string) => void = () => {},

  activitySegmentReadBounds?: ActivitySegmentReadBounds
): AgentSessionSyncSource {
  const source: AgentSessionSyncSource = {
    readSessionCompactFilterCapabilities: () =>
      readSqliteSessionCompactFilterCapabilities(prisma),

    ...createSyncBurndownReaders(prisma),

    ...createSessionDetailLinkReaders(prisma),
    ...createSessionLocCostReader(prisma),

    ...createSessionDetailReaders(prisma),
    ...createSessionEventPageReader(prisma),
    ...createSessionCursorRowReaders(prisma),

    async listRepositoryScopedSessionIds(
      repositories: readonly string[],
      cache: SessionAttributionResolverCache,
      options?: RepositoryScopedSessionIdsOptions
    ): Promise<string[]> {
      return await listSqliteRepositoryScopedSessionIds(
        prisma,
        repositories,
        cache,
        options
      );
    },
    async listSessionCursorPage(
      request: SessionListCursorPageRequest
    ): Promise<SessionListCursorPage> {
      return listSqliteSessionCursorPage(prisma, request);
    },
    ...createSessionListProjectionReaders(prisma, () => source),

    async listUpdatedSessionCursorRows(
      sinceUpdatedAt: string,
      observedTopIds: readonly string[]
    ): Promise<SessionUpdateCursorRow[]> {
      const exclusionClause =
        observedTopIds.length > 0
          ? `AND id NOT IN (${observedTopIds
              .map((_, index) => `$${index + 2}`)
              .join(", ")})`
          : "";
      return prisma.read((reader) =>
        reader.$queryRawUnsafe<SessionUpdateCursorRow[]>(
          `
          SELECT id, updated_at, created_at
          FROM sessions
          WHERE updated_at > $1
             OR (updated_at = $1 ${exclusionClause})
          ORDER BY updated_at DESC, id DESC
        `,
          sinceUpdatedAt,
          ...observedTopIds
        )
      );
    },
    async loadSyncedSessions(
      ids: string[],
      cache: SessionAttributionResolverCache,
      options?: SyncedSessionLoadOptions
    ): Promise<SyncedAgentSession[]> {
      const sessions = await loadSqliteSyncedSessions(
        prisma,
        ids,
        cache,
        options,
        log,
        activitySegmentReadBounds
      );

      if (!options?.readOnly) {
        await persistLocalFrustration(prisma, sessions).catch(() => {});
      }
      return sessions;
    },

    findExistingSessionIds(ids: string[]): Promise<string[]> {
      return findSqliteExistingSessionIds(prisma, ids);
    },
    async findLocallyOversizedSessions(
      ids: string[],
      maxBytes: number
    ): Promise<{ id: string; payloadBytes: number }[]> {
      return findSqliteLocallyOversizedSessions(prisma, ids, maxBytes);
    },

    async loadUsageSessions(ids: string[]): Promise<SyncedAgentSession[]> {
      return loadSqliteUsageSessions(prisma, ids);
    },

    async aggregateUsage(
      filters: AgentSessionUsageAggregateFilters
    ): Promise<AgentSessionUsageAggregate> {
      try {
        return await aggregateSqliteUsage(prisma, filters, {
          attributionByCwd: new Map(),
          repoFullNameByPath: new Map(),
        });
      } catch (error) {
        throw aggregateReadFailure(
          error,
          LocalReadFailedRead.UsageAggregate,
          log
        );
      }
    },

    countSessions(filters: AgentSessionCountFilters): Promise<number> {
      return countSqliteSessionsForFilters(prisma, filters);
    },

    async aggregateAnalytics(
      filters: AgentSessionUsageAggregateFilters,
      cache: SessionAttributionResolverCache
    ): Promise<AgentSessionAnalyticsAggregate> {
      try {
        return await aggregateSqliteAnalytics(prisma, filters, cache);
      } catch (error) {
        throw aggregateReadFailure(
          error,
          LocalReadFailedRead.AnalyticsAggregate,
          log
        );
      }
    },

    ...createSyncDeliveryStateDelegates(prisma, log),

    ...createComponentSyncReaders(prisma),
  };
  return source;
}

async function aggregateSqliteUsage(
  prisma: DesktopPrisma,
  filters: AgentSessionUsageAggregateFilters,
  cache: SessionAttributionResolverCache
): Promise<AgentSessionUsageAggregate> {
  await yieldDbHostLoop();

  if (filters.quality && filters.quality !== "all") {
    const rows = await readResolvedUsageSnapshot(
      prisma,
      filters,
      async (snapshot, clause, params, validation) => {
        await assertValidSessionWorkOperands(
          snapshot,
          validation.clause,
          validation.params
        );
        return readNarrowedUsageRows(snapshot, clause, params);
      }
    );
    await yieldDbHostLoop();
    return foldSqliteUsageAggregate(prisma, rows, cache, true);
  }

  const {
    tokenRows,
    harnessRows,
    primaryModelRows,
    userRows,
    repoRows,
    boundsRow,
  } = await readResolvedUsageSnapshot(
    prisma,
    filters,
    async (tx, clause, params, validation) => {
      await assertValidSessionWorkOperands(
        tx,
        validation.clause,
        validation.params
      );
      const tokenResult = await tx.$queryRawUnsafe<UsageTokenGroupRow[]>(
        `
        SELECT
          s.billing_mode AS billing_mode,
          s.harness AS harness,
          t.model AS model,
          -- Current and pre-compaction baseline tokens share one usage basis.
          SUM(COALESCE(t.input_tokens, 0) + COALESCE(t.baseline_input, 0)) AS input_tokens,
          SUM(COALESCE(t.output_tokens, 0) + COALESCE(t.baseline_output, 0)) AS output_tokens,
          SUM(COALESCE(t.cache_read_tokens, 0) + COALESCE(t.baseline_cache_read, 0)) AS cache_read_tokens,
          SUM(COALESCE(t.cache_write_tokens, 0) + COALESCE(t.baseline_cache_write, 0)) AS cache_write_tokens,
          COUNT(DISTINCT t.session_id) AS session_count,
          SUM(t.cost_usd_estimated) AS estimated_cost_usd,
          ${invalidSessionCostAggregateSql("t.cost_usd_estimated")} AS invalid_estimated_cost,
          -- Reprice unpriced rows on that same effective token basis.
          SUM(CASE WHEN t.cost_usd_estimated IS NULL THEN COALESCE(t.input_tokens, 0) + COALESCE(t.baseline_input, 0) ELSE 0 END) AS unpriced_input_tokens,
          SUM(CASE WHEN t.cost_usd_estimated IS NULL THEN COALESCE(t.output_tokens, 0) + COALESCE(t.baseline_output, 0) ELSE 0 END) AS unpriced_output_tokens,
          SUM(CASE WHEN t.cost_usd_estimated IS NULL THEN COALESCE(t.cache_read_tokens, 0) + COALESCE(t.baseline_cache_read, 0) ELSE 0 END) AS unpriced_cache_read_tokens,
          SUM(CASE WHEN t.cost_usd_estimated IS NULL THEN COALESCE(t.cache_write_tokens, 0) + COALESCE(t.baseline_cache_write, 0) ELSE 0 END) AS unpriced_cache_write_tokens,
          SUM(CASE WHEN t.cost_usd_estimated IS NULL THEN COALESCE(t.cache_write_1h_tokens, 0) ELSE 0 END) AS unpriced_cache_write_1h_tokens
        FROM token_usage t
        JOIN sessions s ON s.id = t.session_id
        ${clause}
        GROUP BY s.billing_mode, s.harness, t.model
        ORDER BY s.harness, t.model, s.billing_mode
      `,
        ...params
      );

      const harnessResult = await tx.$queryRawUnsafe<UsageHarnessCountRow[]>(
        `
        SELECT s.harness AS harness, COUNT(*) AS session_count
        FROM sessions s
        ${clause}
        GROUP BY s.harness
        ORDER BY s.harness
      `,
        ...params
      );

      const primaryModelResult = await tx.$queryRawUnsafe<UsageModelCountRow[]>(
        `
        SELECT s.model AS model, COUNT(*) AS session_count
        FROM sessions s
        ${clause}
        GROUP BY s.model
        ORDER BY s.model
      `,
        ...params
      );

      const userResult = await tx.$queryRawUnsafe<UsageUserCountRow[]>(
        `
        SELECT s.user_id AS user_id, COUNT(*) AS session_count
        FROM sessions s
        ${clause}
        GROUP BY s.user_id
        ORDER BY s.user_id
      `,
        ...params
      );

      const repoResult = await tx.$queryRawUnsafe<UsageRepoCountRow[]>(
        `
        SELECT s.cwd AS cwd, s.repo_full_name AS repo_full_name, COUNT(*) AS session_count
        FROM sessions s
        ${clause}
        GROUP BY s.cwd, s.repo_full_name
        ORDER BY s.cwd, s.repo_full_name
      `,
        ...params
      );

      const boundsResult = await tx.$queryRawUnsafe<UsageBoundsRow[]>(
        `
        SELECT
          MIN(${SESSION_STARTED_AT_BOUNDS_EXPR}) AS earliest_session_at,
          MAX(${SESSION_STARTED_AT_BOUNDS_EXPR}) AS latest_session_at
        FROM sessions s
        ${clause}
      `,
        ...params
      );

      return {
        tokenRows: tokenResult,
        harnessRows: harnessResult,
        primaryModelRows: primaryModelResult,
        userRows: userResult,
        repoRows: repoResult,
        boundsRow: boundsResult[0] ?? null,
      };
    }
  );

  await yieldDbHostLoop();

  return foldSqliteUsageAggregate(
    prisma,
    { tokenRows, harnessRows, primaryModelRows, userRows, repoRows, boundsRow },
    cache,
    filters.quality !== undefined && filters.quality !== "all"
  );
}

async function aggregateSqliteAnalytics(
  prisma: DesktopPrisma,
  filters: AgentSessionUsageAggregateFilters,
  cache: SessionAttributionResolverCache
): Promise<AgentSessionAnalyticsAggregate> {
  const durStart = analyticsIsoMsExpr("a.started_at");
  const durEnd = analyticsIsoMsExpr("a.ended_at");

  const durMs =
    "(CASE WHEN a.started_at IS NULL OR a.started_at = '' OR a.ended_at IS NULL OR a.ended_at = '' " +
    `THEN NULL ELSE ${durEnd} - ${durStart} END)`;
  const eventErrorPredicate = ANALYTICS_EVENT_ERROR_PREDICATE.replaceAll(
    "{col}",
    "e.event_type"
  );

  await yieldDbHostLoop();

  const { toolRows, agentRows, repoRows, repoCostRows } =
    await readResolvedUsageSnapshot(
      prisma,
      filters,
      async (tx, clause, params, validation) => {
        await assertValidSessionWorkOperands(
          tx,
          validation.clause,
          validation.params
        );
        const toolRows = await tx.$queryRawUnsafe<
          {
            tool_name: string;
            invocation_count: number | string | null;
            error_count: number | string | null;
            session_count: number | string | null;
          }[]
        >(
          `
        -- byTool — events joined to filtered sessions, over the tool-bearing rows.
        --
        -- ISS-5493: exclude empty tool names as the hydrated fold does; retain
        -- the idx_events_tool_session partial-index predicate.
        SELECT
          e.tool_name AS tool_name,
          COUNT(*) AS invocation_count,
          SUM(CASE WHEN ${eventErrorPredicate} THEN 1 ELSE 0 END) AS error_count,
          COUNT(DISTINCT e.session_id) AS session_count
        FROM events e
        JOIN sessions s ON s.id = e.session_id
        ${clause}
        ${clause ? "AND" : "WHERE"} ${toolInvocationPredicate("e.tool_name")}
        GROUP BY e.tool_name
      `,
          ...params
        );
        throwIfStoreReadCancelled();

        const agentRows = await tx.$queryRawUnsafe<
          {
            agent_type: string;
            count: number | string | null;
            success_count: number | string | null;
            failed_count: number | string | null;
            duration_total_ms: number | string | null;
            duration_count: number | string | null;
          }[]
        >(
          `
        SELECT
          COALESCE(a.subagent_type, a.type, 'unknown') AS agent_type,
          COUNT(*) AS count,
          SUM(CASE WHEN (lower(a.status) LIKE '%success%' OR lower(a.status) LIKE '%complete%' OR lower(a.status) LIKE '%done%') THEN 1 ELSE 0 END) AS success_count,
          SUM(CASE WHEN (lower(a.status) LIKE '%error%' OR lower(a.status) LIKE '%fail%') THEN 1 ELSE 0 END) AS failed_count,
          SUM(CASE WHEN ${durMs} IS NOT NULL AND ${durMs} >= 0 THEN ${durMs} ELSE 0 END) AS duration_total_ms,
          SUM(CASE WHEN ${durMs} IS NOT NULL AND ${durMs} >= 0 THEN 1 ELSE 0 END) AS duration_count
        FROM agents a
        JOIN sessions s ON s.id = a.session_id
        ${clause}
        GROUP BY COALESCE(a.subagent_type, a.type, 'unknown')
      `,
          ...params
        );
        throwIfStoreReadCancelled();

        const repoResult = await tx.$queryRawUnsafe<
          {
            cwd: string | null;
            repo_full_name: string | null;
            session_count: number | string | null;
            input_tokens: string | null;
            output_tokens: string | null;
            error_count: number | string | null;
          }[]
        >(
          `
        WITH filtered AS (
          SELECT s.id AS id, s.cwd AS cwd, s.repo_full_name AS repo_full_name
          FROM sessions s
          ${clause}
        ),
        per_session_tokens AS (
          -- FEA-3317: fold pre-compaction baseline_* into the reported per-repo
          -- token totals so they match the hydrate buildAnalytics repository fold
          -- path (sumTokenUsage over effective tokenUsageByModel) for compacted
          -- rows. baseline_* is NOT NULL DEFAULT 0 → current-only when never
          -- compacted.
          SELECT t.session_id AS session_id,
            SUM(COALESCE(t.input_tokens, 0) + COALESCE(t.baseline_input, 0)) AS input_tokens,
            SUM(COALESCE(t.output_tokens, 0) + COALESCE(t.baseline_output, 0)) AS output_tokens
          FROM token_usage t
          JOIN filtered f ON f.id = t.session_id
          GROUP BY t.session_id
        ),
        per_session_errors AS (
          -- ISS-5493 considered sourcing this from the materialized
          -- session_analytics.error_events (same error/fail predicate, one
          -- fewer events pass). It must NOT: that rollup is only written at
          -- import, boot-backfill, and the targeted heals, and the backfill
          -- anti-joins sessions MISSING a row rather than refreshing stale
          -- ones. A hook-ingested session (Claude runs in "hooks" collection
          -- mode, where FEA-1839 deliberately starts no live watcher) therefore
          -- has no rollup row at all until the next boot, so a rollup-sourced
          -- error count reads 0 for the whole app run while the hydrate path
          -- reports the real number — the same screen contradicting itself.
          SELECT e.session_id AS session_id,
            SUM(CASE WHEN ${eventErrorPredicate} THEN 1 ELSE 0 END) AS error_count
          FROM events e
          JOIN filtered f ON f.id = e.session_id
          GROUP BY e.session_id
        )
        SELECT
          f.cwd AS cwd,
          f.repo_full_name AS repo_full_name,
          COUNT(*) AS session_count,
          SUM(COALESCE(pt.input_tokens, 0)) AS input_tokens,
          SUM(COALESCE(pt.output_tokens, 0)) AS output_tokens,
          SUM(COALESCE(pe.error_count, 0)) AS error_count
        FROM filtered f
        LEFT JOIN per_session_tokens pt ON pt.session_id = f.id
        LEFT JOIN per_session_errors pe ON pe.session_id = f.id
        GROUP BY f.cwd, f.repo_full_name
      `,
          ...params
        );
        throwIfStoreReadCancelled();

        const repoCostResult = await tx.$queryRawUnsafe<
          {
            cwd: string | null;
            repo_full_name: string | null;
            model: string | null;
            estimated_cost_usd: number | null;
            unpriced_input_tokens: string | null;
            unpriced_output_tokens: string | null;
            unpriced_cache_read_tokens: string | null;
            unpriced_cache_write_tokens: string | null;
            unpriced_cache_write_1h_tokens: string | null;
          }[]
        >(
          `
        WITH filtered AS (
          SELECT s.id AS id, s.cwd AS cwd, s.repo_full_name AS repo_full_name
          FROM sessions s
          ${clause}
        )
        SELECT
          f.cwd AS cwd,
          f.repo_full_name AS repo_full_name,
          t.model AS model,
          SUM(t.cost_usd_estimated) AS estimated_cost_usd,
          -- FEA-3317: fold pre-compaction baseline_* into the unpriced-token sums
          -- so the per-(cwd, model) on-the-fly reprice below prices the EFFECTIVE
          -- total, keeping this cost rollup mirrored EXACTLY with
          -- aggregateSqliteUsage (both undercounted compacted pricing misses).
          SUM(CASE WHEN t.cost_usd_estimated IS NULL THEN COALESCE(t.input_tokens, 0) + COALESCE(t.baseline_input, 0) ELSE 0 END) AS unpriced_input_tokens,
          SUM(CASE WHEN t.cost_usd_estimated IS NULL THEN COALESCE(t.output_tokens, 0) + COALESCE(t.baseline_output, 0) ELSE 0 END) AS unpriced_output_tokens,
          SUM(CASE WHEN t.cost_usd_estimated IS NULL THEN COALESCE(t.cache_read_tokens, 0) + COALESCE(t.baseline_cache_read, 0) ELSE 0 END) AS unpriced_cache_read_tokens,
          SUM(CASE WHEN t.cost_usd_estimated IS NULL THEN COALESCE(t.cache_write_tokens, 0) + COALESCE(t.baseline_cache_write, 0) ELSE 0 END) AS unpriced_cache_write_tokens,
          SUM(CASE WHEN t.cost_usd_estimated IS NULL THEN COALESCE(t.cache_write_1h_tokens, 0) ELSE 0 END) AS unpriced_cache_write_1h_tokens
        FROM token_usage t
        JOIN filtered f ON f.id = t.session_id
        GROUP BY f.cwd, f.repo_full_name, t.model
      `,
          ...params
        );

        return {
          toolRows,
          agentRows,
          repoRows: repoResult,
          repoCostRows: repoCostResult,
        };
      }
    );

  await yieldDbHostLoop();

  const byTool: AgentSessionAnalyticsToolGroup[] = toolRows.map((row) => ({
    toolName: row.tool_name,
    invocationCount: Number(row.invocation_count ?? 0),
    errorCount: Number(row.error_count ?? 0),
    sessionCount: Number(row.session_count ?? 0),
  }));

  const byAgentType: AgentSessionAnalyticsAgentTypeGroup[] = agentRows.map(
    (row) => ({
      agentType: row.agent_type,
      count: Number(row.count ?? 0),
      successCount: Number(row.success_count ?? 0),
      failedCount: Number(row.failed_count ?? 0),
      durationTotalMs: Number(row.duration_total_ms ?? 0),
      durationCount: Number(row.duration_count ?? 0),
    })
  );

  const byRepository = await resolveAnalyticsRepositoryGroups(
    repoRows,
    repoCostRows,
    cache
  );

  return { byTool, byAgentType, byRepository };
}

async function loadSqliteSyncedSessions(
  prisma: DesktopPrisma,
  ids: string[],
  cache: SessionAttributionResolverCache,
  options?: SyncedSessionLoadOptions,
  log: (message: string) => void = () => {},
  activitySegmentReadBounds?: ActivitySegmentReadBounds
): Promise<SyncedAgentSession[]> {
  if (ids.length === 0) {
    return [];
  }

  if (ids.length === 1) {
    const chunk = await prisma.read((reader) =>
      loadSqliteSyncedSessionsChunk(
        reader,
        ids,
        cache,
        options,
        log,
        activitySegmentReadBounds
      )
    );

    if (!options?.readOnly) {
      await persistResolvedRepoFullNames(prisma, chunk.repoFullNameWriteBacks);
    }
    return chunk.sessions;
  }
  const out: SyncedAgentSession[] = [];
  const chunks = await planSyncedSessionHydration(prisma, ids, options, log);
  for (let i = 0; i < chunks.length; i++) {
    const loaded = await prisma.read((reader) =>
      loadSqliteSyncedSessionsChunk(
        reader,
        chunks[i],
        cache,
        options,
        log,
        activitySegmentReadBounds
      )
    );
    for (const session of loaded.sessions) {
      out.push(session);
    }

    if (!options?.readOnly) {
      await persistResolvedRepoFullNames(prisma, loaded.repoFullNameWriteBacks);
    }

    if (i < chunks.length - 1) {
      await yieldDbHostLoop();
    }
  }
  return out;
}

type SyncedSessionsChunk = {
  sessions: SyncedAgentSession[];
  repoFullNameWriteBacks: RepoFullNameWriteBack[];
};

async function loadSqliteSyncedSessionsChunk(
  reader: DesktopPrismaReadClient,
  ids: string[],
  cache: SessionAttributionResolverCache,
  options?: SyncedSessionLoadOptions,
  log: (message: string) => void = () => {},
  activitySegmentReadBounds?: ActivitySegmentReadBounds
): Promise<SyncedSessionsChunk> {
  if (ids.length === 0) {
    return { sessions: [], repoFullNameWriteBacks: [] };
  }
  const sessionRows = await selectSessionRows(reader, ids, options);
  const tokenRows = await selectTokenUsageRows(reader, ids);
  const invocationCountBySessionId = await selectInvocationCountRows(
    reader,
    ids
  );
  const agentRows = await selectRowsByIds<SqliteAgentRow>(
    reader,
    `
      SELECT
        id,
        session_id,
        name,
        type,
        subagent_type,
        status,
        current_tool,
        started_at,
        updated_at,
        ended_at,
        awaiting_input_since,
        parent_agent_id,
        metadata
      FROM agents
      WHERE session_id IN (__IDS__)
      ORDER BY session_id ASC, started_at ASC, id ASC
    `,
    ids
  );

  const eventDataColumn = options?.omitEventData ? "NULL AS data" : "data";
  const eventRows = await selectEventRows(
    reader,
    ids,
    eventDataColumn,
    options?.eventRowCap
  );
  const tokenEventRows = await selectTokenEventRows(reader, ids, options);

  const activitySegments = await selectBoundedActivitySegments(
    reader,
    ids,
    activitySegmentReadBounds
  );
  const sessionActivityMetricsRows = await readActivityMetrics(reader, ids);
  const sessionAnalyticsRows = await readSessionAnalyticsRows(reader, ids);
  const artifactLinkRows = await readArtifactLinkRows(reader, ids, options);
  const pullRequestRows = await readPullRequestRows(reader, ids);

  const pullRequestLifecycleRows = await readPullRequestLifecycleRows(
    reader,
    ids
  );

  const includeComponentUsage =
    options?.includeComponentUsage ?? !options?.omitEventData;
  const componentUsageBySessionId = includeComponentUsage
    ? await selectComponentUsageRows(reader, ids)
    : new Map<string, SqliteComponentUsageRow[]>();

  const viewedSessionIds = await selectViewedSessionIds(reader, ids);

  const { bySessionId, writeBacks } = await resolveSyncAttributions(
    sessionRows,
    cache,
    groupRowsBySessionId(artifactLinkRows)
  );
  const sessions = assembleSyncedSessions(ids, {
    sessionRows,
    agentRows,
    eventRows,
    tokenRows,
    tokenEventRows,
    segmentRows: activitySegments.rows,

    segmentOverflowSessionIds: activitySegments.overflowedSessionIds,
    sessionAnalyticsRows,
    sessionActivityMetricsRows,
    artifactLinkRows,
    pullRequestRows,
    pullRequestLifecycleRows,
    componentUsageBySessionId,
    invocationCountBySessionId,
    viewedSessionIds,
    omitEventData: options?.omitEventData ?? false,
    includeMonitoredSessionActivity:
      options?.includeMonitoredSessionActivity ?? false,

    eventRowFetchLimit: resolveEventRowFetchLimit(options?.eventRowCap),
    resolveAttribution: (sessionId) => bySessionId.get(sessionId) ?? undefined,
    log,
  });
  return {
    sessions: await attachOperationEvidence(reader, sessions),
    repoFullNameWriteBacks: writeBacks,
  };
}

async function loadSqliteUsageSessions(
  prisma: DesktopPrisma,
  ids: string[]
): Promise<SyncedAgentSession[]> {
  if (ids.length === 0) {
    return [];
  }
  if (ids.length > SYNCED_SESSION_HYDRATE_CHUNK_SIZE) {
    const out: SyncedAgentSession[] = [];
    for (const chunk of chunkIds(ids, SYNCED_SESSION_HYDRATE_CHUNK_SIZE)) {
      const loaded = await loadSqliteUsageSessions(prisma, chunk);
      for (const session of loaded) {
        out.push(session);
      }
    }
    return out;
  }
  const { sessionRows, tokenRows, invocationCountBySessionId } =
    await prisma.read(async (reader) => ({
      sessionRows: await selectSessionRows(reader, ids),
      tokenRows: await selectTokenUsageRows(reader, ids),
      invocationCountBySessionId: await selectInvocationCountRows(reader, ids),
    }));

  const cache: SessionAttributionResolverCache = {
    attributionByCwd: new Map(),
    repoFullNameByPath: new Map(),
  };
  const repoFullNameById = new Map<string, string | null>();

  const yieldTick = createAttributionYieldCadence();
  for (const row of sessionRows) {
    await yieldTick();
    repoFullNameById.set(
      row.id,
      await resolveRepositoryFullNameStoredFirst(
        row.cwd,
        row.repo_full_name,
        cache
      )
    );
  }
  return assembleSyncedSessions(ids, {
    sessionRows,
    agentRows: [],
    eventRows: [],

    preferStoredLastActivityAt: true,
    tokenRows,
    invocationCountBySessionId,
    tokenEventRows: [],
    segmentRows: [],
    sessionAnalyticsRows: [],
    sessionActivityMetricsRows: [],
    artifactLinkRows: [],
    pullRequestRows: [],
    pullRequestLifecycleRows: [],
    resolveAttribution: (sessionId) => {
      const repositoryFullName = repoFullNameById.get(sessionId) ?? null;
      if (repositoryFullName === null) {
        return undefined;
      }
      return {
        repositoryFullName,
        worktreePath: null,
      };
    },
  });
}

function assembleSyncedSessions(
  ids: string[],
  rows: {
    sessionRows: SqliteSessionRow[];
    agentRows: SqliteAgentRow[];
    eventRows: SqliteEventRow[];
    tokenRows: SqliteTokenUsageRow[];
    tokenEventRows: SqliteTokenEventRow[];
    segmentRows: SyncedSegmentQueryRow[];

    segmentOverflowSessionIds?: ReadonlySet<string>;
    sessionAnalyticsRows: SqliteSessionAnalyticsRow[];
    sessionActivityMetricsRows?: SqliteSessionActivityMetricsRow[];
    artifactLinkRows: SqliteArtifactLinkRow[];
    pullRequestRows: SqlitePullRequestRow[];
    pullRequestLifecycleRows: SqlitePullRequestLifecycleRow[];

    componentUsageBySessionId?: Map<string, SqliteComponentUsageRow[]>;

    invocationCountBySessionId?: Map<string, number>;

    listAgentCountBySessionId?: ReadonlyMap<string, number>;

    viewedSessionIds?: ReadonlySet<string>;

    omitEventData?: boolean;

    includeMonitoredSessionActivity?: boolean;

    eventRowFetchLimit?: number;

    resolveAttribution: (
      sessionId: string
    ) => SyncedAgentSessionAttribution | undefined;

    log?: (message: string) => void;

    preferStoredLastActivityAt?: boolean;
  }
): SyncedAgentSession[] {
  const artifactLinksBySessionId = groupRowsBySessionId(rows.artifactLinkRows);
  const pullRequestsBySessionId = groupRowsBySessionId(rows.pullRequestRows);

  const pullRequestLifecycleBySessionId = groupRowsBySessionId(
    rows.pullRequestLifecycleRows
  );

  const sessionsById = new Map(rows.sessionRows.map((row) => [row.id, row]));
  const agentsBySessionId = groupRowsBySessionId(rows.agentRows);
  const eventsBySessionId = groupRowsBySessionId(rows.eventRows);
  const tokenUsageBySessionId = groupRowsBySessionId(rows.tokenRows);
  const tokenEventsBySessionId = groupRowsBySessionId(rows.tokenEventRows);
  const segmentsBySessionId = groupSegmentsBySessionId(rows.segmentRows);
  const sessionAnalyticsBySessionId = new Map(
    rows.sessionAnalyticsRows.map((row) => [row.session_id, row])
  );
  const metricsById = indexActivityMetrics(rows.sessionActivityMetricsRows);

  const componentUsageBySessionId =
    rows.componentUsageBySessionId ??
    new Map<string, SqliteComponentUsageRow[]>();

  return ids.flatMap((id) => {
    const row = sessionsById.get(id);
    if (!row) {
      return [];
    }
    const attribution = rows.resolveAttribution(row.id);
    const storedMetadata = parseJsonObjectText(row.metadata);
    const metadata = withoutMonitoredActivityOnlyMetadata(storedMetadata);
    const invocationCount = rows.invocationCountBySessionId?.get(id) ?? 0;

    const linkRows = artifactLinksBySessionId.get(id) ?? [];
    const artifactRefs: SyncedArtifactRef[] = [];
    const prRefs: SyncedSessionPrRef[] = [];

    const prLifecycleByKey = new Map<string, SqlitePullRequestLifecycleRow>();
    for (const lc of pullRequestLifecycleBySessionId.get(id) ?? []) {
      if (lc.repo_full_name && lc.pr_number != null) {
        prLifecycleByKey.set(`${lc.repo_full_name}#${lc.pr_number}`, lc);
      }
    }
    for (const link of linkRows) {
      const repo = boundedWireString(
        link.repo_full_name,
        REPOSITORY_FULL_NAME_MAX_LENGTH
      );
      if (link.target_kind === "closedloop_artifact" && link.slug) {
        const relation = toArtifactRefRelation(link.relation);
        const observedAt = resolveLinkObservedAt(link);
        artifactRefs.push({
          kind: ArtifactRefTargetKind.ClosedloopArtifact,
          slug: link.slug,
          isPrimary: link.is_primary,
          method: link.method,
          ...(relation ? { relation } : {}),
          ...(observedAt ? { observedAt } : {}),
        });
      } else if (
        link.target_kind === "branch" &&
        repo &&
        link.branch_name &&
        link.branch_name.length <= BRANCH_NAME_MAX_LENGTH
      ) {
        const {
          observedAt,
          relation,
          branchLifecycleEvents,
          branchParticipation,
        } = persistedBranchLinkSyncEvidence(link);
        const monitoredSessionActivity = rows.includeMonitoredSessionActivity
          ? monitoredSessionActivityFromEvidence(link.link_evidence ?? null)
          : undefined;
        artifactRefs.push({
          kind: ArtifactRefTargetKind.Branch,
          repositoryFullName: repo,
          branchName: link.branch_name,
          method: link.method,
          relation,
          ...branchRefPriorityField(link.priority),
          ...(branchParticipation ? { branchParticipation } : {}),
          ...(observedAt ? { observedAt } : {}),
          ...(branchLifecycleEvents.length > 0
            ? { branchLifecycleEvents }
            : {}),
          ...(monitoredSessionActivity ? { monitoredSessionActivity } : {}),
        });
      } else if (
        link.target_kind === "pull_request" &&
        repo &&
        link.pr_number != null
      ) {
        const { observedAt, relation, branchLifecycleEvents } =
          persistedPullRequestLinkSyncEvidence(link);
        const lifecycle = prLifecycleByKey.get(`${repo}#${link.pr_number}`);
        const monitoredSessionActivity = rows.includeMonitoredSessionActivity
          ? monitoredSessionActivityFromEvidence(link.link_evidence ?? null)
          : undefined;

        const headBranch = boundedWireString(
          link.branch_name,
          SYNCED_PR_HEAD_BRANCH_MAX_LENGTH
        );
        artifactRefs.push({
          kind: ArtifactRefTargetKind.PullRequest,
          repositoryFullName: repo,
          prNumber: link.pr_number,
          method: link.method,
          relation,
          ...(observedAt ? { observedAt } : {}),
          ...(branchLifecycleEvents.length > 0
            ? { branchLifecycleEvents }
            : {}),
          ...(monitoredSessionActivity ? { monitoredSessionActivity } : {}),
          ...(headBranch ? { branchName: headBranch } : {}),
          ...buildPullRequestArtifactRefFacts(link, lifecycle),
        });
        const prRef = buildSyncedSessionPrRef(link);
        if (prRef) {
          prRefs.push(prRef);
        }
      } else if (link.target_kind === "commit" && repo) {
        artifactRefs.push(...storedCommitArtifactRefs(link, repo));
      } else if (link.target_kind === ArtifactRefTargetKind.StorybookStory) {
        artifactRefs.push(...buildStorybookStoryArtifactRefs(link));
      }
    }
    if (rows.includeMonitoredSessionActivity) {
      artifactRefs.push(
        ...monitoredActivityOnlyRefsFromMetadata(storedMetadata)
      );
    }
    const tokenUsageByModel: SyncedAgentSessionTokenUsage[] = (
      tokenUsageBySessionId.get(id) ?? []
    ).map((tokenRow) => {
      const inputTokens = addStorageTokenCounts(
        tokenRow.input_tokens,
        tokenRow.baseline_input,
        "sync.input"
      );
      const outputTokens = addStorageTokenCounts(
        tokenRow.output_tokens,
        tokenRow.baseline_output,
        "sync.output"
      );
      const cacheReadTokens = addStorageTokenCounts(
        tokenRow.cache_read_tokens,
        tokenRow.baseline_cache_read,
        "sync.cache_read"
      );
      const cacheWriteTokens = addStorageTokenCounts(
        tokenRow.cache_write_tokens,
        tokenRow.baseline_cache_write,
        "sync.cache_write"
      );

      const cacheWrite5mTokens =
        tokenRow.cache_write_5m_tokens === null ||
        tokenRow.cache_write_5m_tokens === undefined
          ? null
          : tokenCountValue(
              tokenRow.cache_write_5m_tokens,
              "sync.cache_write_5m"
            );
      const cacheWrite1hTokens =
        tokenRow.cache_write_1h_tokens === null ||
        tokenRow.cache_write_1h_tokens === undefined
          ? null
          : tokenCountValue(
              tokenRow.cache_write_1h_tokens,
              "sync.cache_write_1h"
            );
      const estimatedCostUsd = resolveTokenUsageCostUsd({
        ...tokenRow,
        input_tokens: inputTokens,
        output_tokens: outputTokens,
        cache_read_tokens: cacheReadTokens,
        cache_write_tokens: cacheWriteTokens,
        cache_write_1h_tokens: cacheWrite1hTokens,
      });
      return {
        model: tokenRow.model,
        inputTokens,
        outputTokens,
        cacheReadTokens,
        cacheWriteTokens,
        ...(cacheWrite5mTokens === null && cacheWrite1hTokens === null
          ? {}
          : { cacheWrite5mTokens, cacheWrite1hTokens }),
        ...(estimatedCostUsd === undefined ? {} : { estimatedCostUsd }),
      };
    });

    const sessionTokenEventRows = tokenEventsBySessionId.get(id) ?? [];
    const tokenEvents: SyncedAgentSessionTokenEvent[] =
      sessionTokenEventRows.map((eventRow) =>
        mapSyncedTokenEvent(id, eventRow)
      );
    const sessionAnalyticsRow = sessionAnalyticsBySessionId.get(id);

    const sessionAnalytics = mapSyncedSessionAnalytics(
      sessionAnalyticsRow,
      resolveSyncedSessionCostUsd(
        sessionAnalyticsRow?.est_cost,
        row.cost_usd_estimated,
        tokenUsageBySessionId.get(id) ?? []
      )
    );
    const sessionEventRows = eventsBySessionId.get(id) ?? [];
    const timelineRows = buildTraceTimelineRows(metadata, sessionEventRows);
    const traceTokenEvents = mapTraceTokenEvents(id, sessionTokenEventRows);
    const traceFields = buildSessionTraceSyncFields({
      startedAt: row.started_at,
      updatedAt: row.updated_at,
      endedAt: row.ended_at,
      metadata,
      artifactLinkBranch: resolveArtifactLinkBranch(linkRows),
      events: sessionEventRows,
      timelineRows,
      tokenEvents: traceTokenEvents,
      localPullRequests: pullRequestsBySessionId.get(id) ?? [],
      viewedByUser: rows.viewedSessionIds?.has(id) ?? false,
    });
    const { markers: traceMarkers, ...traceFieldsWithoutMarkers } = traceFields;

    const frustrationRaw = computeFrustrationRaw(
      deriveFrustrationInput(
        sessionEventRows.map((eventRow) => ({
          eventType: eventRow.event_type,
          summary: eventRow.summary,
          data: eventRow.data,
        })),
        {
          steeringEpisodes: traceFields.steeringEpisodes,
          correctionCount: traceFields.correctionSources?.length,
          phaseLoopbacks: traceFields.phaseLoopbacks?.length,
          throttles: traceFields.throttles?.length,
        }
      )
    );

    const artifactMarkers = buildArtifactSessionMarkers({
      startedAt: row.started_at,
      updatedAt: row.updated_at,
      endedAt: row.ended_at,
      endMs: resolveTraceEndMs({
        updatedAt: row.updated_at,
        endedAt: row.ended_at,
        timelineRows,
        tokenEvents: traceTokenEvents,
      }),
      links: linkRows,
      timelineRows: timelineRows.map((timelineRow) => ({
        createdAt: timelineRow.createdAt,
      })),
    });
    const markers = mergeSessionMarkers(
      traceMarkers ?? [],
      artifactMarkers
    ).slice(0, SESSION_TRACE_SOURCE_LIMITS.markers);

    let lastActivityAt = deriveSessionLastActivityAt(
      row.started_at ?? null,
      sessionEventRows
    );

    const eventReadTruncated =
      rows.eventRowFetchLimit !== undefined &&
      sessionEventRows.length >= rows.eventRowFetchLimit;
    if (rows.preferStoredLastActivityAt || eventReadTruncated) {
      lastActivityAt = resolveSessionLastActivityAt(
        row.last_activity_at,
        lastActivityAt
      );
    }

    const tiling = resolveSyncedSessionTiling({
      sessionId: id,
      segments: segmentsBySessionId.get(id) ?? [],
      refused: rows.segmentOverflowSessionIds?.has(id) === true,
      log: rows.log,
    });

    return [
      {
        ...toSyncedSessionSyncHead(row),
        harness: row.harness,
        billingMode: resolveBillingModeForRow(row),
        cwd: row.cwd,
        model: row.model,
        startedAt: row.started_at,
        updatedAt: row.updated_at,
        lastActivityAt,
        endedAt: row.ended_at,
        awaitingInputSince: row.awaiting_input_since,
        endsWithError: sqliteFlagToNullableBoolean(row.ends_with_error),
        metadata,
        ...(row.user_id ? { userId: row.user_id } : {}),
        ...(row.organization_id ? { organizationId: row.organization_id } : {}),
        deviceTimeZone: localTimeZone(),
        dataRevision: row.data_revision,
        ...componentInvocationCountPatch(invocationCount),
        ...(rows.listAgentCountBySessionId?.has(id)
          ? { listAgentCount: rows.listAgentCountBySessionId.get(id) }
          : {}),

        frustrationRaw,
        frustrationScoreVersion: FRUSTRATION_SCORE_VERSION,
        ...authoritativeCostPatch(row, rows.log),
        ...(attribution ? { attribution } : {}),
        ...traceFieldsWithoutMarkers,
        ...(markers.length > 0 ? { markers } : {}),
        ...(artifactRefs.length > 0 ? { artifactRefs } : {}),
        prRefs,
        agents: (agentsBySessionId.get(id) ?? []).map((agentRow) => ({
          externalAgentId: agentRow.id,
          name: agentRow.name,
          type: agentRow.type,
          subagentType: agentRow.subagent_type,
          status: agentRow.status,
          currentTool: agentRow.current_tool,
          startedAt: agentRow.started_at,
          updatedAt: agentRow.updated_at,
          endedAt: agentRow.ended_at,
          awaitingInputSince: agentRow.awaiting_input_since,
          parentExternalAgentId: agentRow.parent_agent_id,
          metadata: parseJsonObjectText(agentRow.metadata),
        })),
        events: sessionEventRows.map((eventRow) => ({
          externalEventId: String(eventRow.id),
          agentExternalId: eventRow.agent_id,
          eventType: eventRow.event_type,
          toolName: eventRow.tool_name,
          summary: eventRow.summary,

          ...(rows.omitEventData
            ? {}
            : { data: parseJsonValueText(eventRow.data) }),
          createdAt: eventRow.created_at,
        })),
        tokenUsageByModel,

        ...(tokenEvents.length > 0 ? { tokenEvents } : {}),

        ...tiling,
        ...(sessionAnalytics ? { sessionAnalytics } : {}),

        ...syncedActivityMetricsField(metricsById, id),

        ...buildSessionComponentUsageField(
          componentUsageBySessionId.get(id) ?? [],
          metadata,
          (message) => rows.log?.(`sync-source: session ${id} ${message}`)
        ),
      },
    ];
  });
}

export async function getArtifactSessionUsage(
  prisma: DesktopPrisma,
  slugs: string[]
): Promise<LocalArtifactSessionUsage[]> {
  if (slugs.length === 0) {
    return [];
  }
  const placeholders = slugs.map((_, i) => `$${i + 1}`).join(", ");

  const countRows = await prisma.client.$queryRawUnsafe<
    {
      slug: string;
      session_count: string;
    }[]
  >(
    `
      SELECT a.slug, COUNT(DISTINCT sal.session_id) AS session_count
      FROM session_artifact_links sal
      JOIN artifacts a ON a.id = sal.artifact_id
      WHERE a.kind = 'closedloop_artifact'
        AND a.slug IN (${placeholders})
      GROUP BY a.slug
    `,
    ...slugs
  );

  const modelRows = await prisma.client.$queryRawUnsafe<
    {
      slug: string;
      model: string;
      input_tokens: string;
      output_tokens: string;
      cache_read_tokens: string;
      cache_write_tokens: string;
      cost_usd_estimated: string | null;
      unpriced_input_tokens: string | null;
      unpriced_output_tokens: string | null;
      unpriced_cache_read_tokens: string | null;
      unpriced_cache_write_tokens: string | null;
      unpriced_cache_write_1h_tokens: string | null;
    }[]
  >(
    `
      -- FEA-3391: fold the pre-compaction baselines into the effective totals
      -- (input_tokens + baseline_input, …) so per-artifact cost attribution
      -- counts all incurred tokens, not just the post-compaction subset. The
      -- raw current columns undercount any compacted session; the unpriced
      -- sums below reprice from the same folded totals. Mirrors the
      -- session_analytics upsert fold in session-analytics-rollup.ts.
      SELECT
        a.slug,
        tu.model,
        -- FEA-3317: fold pre-compaction baseline_* into BOTH the reported token
        -- totals and the unpriced-token reprice sums, mirroring
        -- aggregateSqliteUsage / aggregateSqliteAnalytics and the sync
        -- projection, so a compacted artifact session reports its effective
        -- (current + baseline) tokens and reprices its cost on that total.
        -- baseline_* is NOT NULL DEFAULT 0 → current-only when never compacted.
        COALESCE(SUM(COALESCE(tu.input_tokens, 0) + COALESCE(tu.baseline_input, 0)), 0) AS input_tokens,
        COALESCE(SUM(COALESCE(tu.output_tokens, 0) + COALESCE(tu.baseline_output, 0)), 0) AS output_tokens,
        COALESCE(SUM(COALESCE(tu.cache_read_tokens, 0) + COALESCE(tu.baseline_cache_read, 0)), 0) AS cache_read_tokens,
        COALESCE(SUM(COALESCE(tu.cache_write_tokens, 0) + COALESCE(tu.baseline_cache_write, 0)), 0) AS cache_write_tokens,
        SUM(tu.cost_usd_estimated) AS cost_usd_estimated,
        SUM(CASE WHEN tu.cost_usd_estimated IS NULL THEN COALESCE(tu.input_tokens, 0) + COALESCE(tu.baseline_input, 0) ELSE 0 END) AS unpriced_input_tokens,
        SUM(CASE WHEN tu.cost_usd_estimated IS NULL THEN COALESCE(tu.output_tokens, 0) + COALESCE(tu.baseline_output, 0) ELSE 0 END) AS unpriced_output_tokens,
        SUM(CASE WHEN tu.cost_usd_estimated IS NULL THEN COALESCE(tu.cache_read_tokens, 0) + COALESCE(tu.baseline_cache_read, 0) ELSE 0 END) AS unpriced_cache_read_tokens,
        SUM(CASE WHEN tu.cost_usd_estimated IS NULL THEN COALESCE(tu.cache_write_tokens, 0) + COALESCE(tu.baseline_cache_write, 0) ELSE 0 END) AS unpriced_cache_write_tokens,
        SUM(CASE WHEN tu.cost_usd_estimated IS NULL THEN COALESCE(tu.cache_write_1h_tokens, 0) ELSE 0 END) AS unpriced_cache_write_1h_tokens
      FROM session_artifact_links sal
      JOIN artifacts a ON a.id = sal.artifact_id
      JOIN token_usage tu ON tu.session_id = sal.session_id
      WHERE a.kind = 'closedloop_artifact'
        AND a.slug IN (${placeholders})
      GROUP BY a.slug, tu.model
    `,
    ...slugs
  );

  const sessionCountBySlug = new Map(
    countRows.map((r) => [r.slug, Number(r.session_count)])
  );

  const modelRowsBySlug = new Map<string, typeof modelRows>();
  for (const row of modelRows) {
    const existing = modelRowsBySlug.get(row.slug);
    if (existing) {
      existing.push(row);
    } else {
      modelRowsBySlug.set(row.slug, [row]);
    }
  }

  return slugs.map((slug) => {
    const sessionCount = sessionCountBySlug.get(slug) ?? 0;
    const rows = modelRowsBySlug.get(slug);
    if (!rows || rows.length === 0) {
      return {
        artifactSlug: slug,
        sessionCount: 0,
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        estimatedCostUsd: 0,
      };
    }
    let totalInput = 0;
    let totalOutput = 0;
    let totalCacheRead = 0;
    let totalCacheWrite = 0;
    let totalCostUsd = 0;
    for (const r of rows) {
      const input = tokenCountValue(r.input_tokens, "artifact.input");
      const output = tokenCountValue(r.output_tokens, "artifact.output");
      const cacheRead = tokenCountValue(
        r.cache_read_tokens,
        "artifact.cache_read"
      );
      const cacheWrite = tokenCountValue(
        r.cache_write_tokens,
        "artifact.cache_write"
      );
      totalInput = addStorageTokenCounts(totalInput, input, "artifact.input");
      totalOutput = addStorageTokenCounts(
        totalOutput,
        output,
        "artifact.output"
      );
      totalCacheRead = addStorageTokenCounts(
        totalCacheRead,
        cacheRead,
        "artifact.cache_read"
      );
      totalCacheWrite = addStorageTokenCounts(
        totalCacheWrite,
        cacheWrite,
        "artifact.cache_write"
      );
      totalCostUsd +=
        Number(r.cost_usd_estimated ?? 0) +
        (resolveTokenUsageCostUsd({
          session_id: "",
          model: r.model,
          input_tokens: tokenCountValue(
            r.unpriced_input_tokens,
            "artifact.unpriced_input"
          ),
          output_tokens: tokenCountValue(
            r.unpriced_output_tokens,
            "artifact.unpriced_output"
          ),
          cache_read_tokens: tokenCountValue(
            r.unpriced_cache_read_tokens,
            "artifact.unpriced_cache_read"
          ),
          cache_write_tokens: tokenCountValue(
            r.unpriced_cache_write_tokens,
            "artifact.unpriced_cache_write"
          ),
          cache_write_1h_tokens: tokenCountValue(
            r.unpriced_cache_write_1h_tokens,
            "artifact.unpriced_cache_write_1h"
          ),
          cost_usd_estimated: null,
        }) ?? 0);
    }
    return {
      artifactSlug: slug,
      sessionCount,
      inputTokens: totalInput,
      outputTokens: totalOutput,
      cacheReadTokens: totalCacheRead,
      cacheWriteTokens: totalCacheWrite,
      estimatedCostUsd: totalCostUsd,
    };
  });
}

export async function loadSqliteMeteredUsageRows(
  prisma: DesktopPrisma,
  cutoffIso: string
): Promise<MeteredUsageRow[]> {
  const rows = await prisma.read((reader) =>
    reader.$queryRawUnsafe<
      {
        session_id: string;
        started_at: string;
        billing_mode: string | null;
        harness: string | null;
        model: string;
        input_tokens: unknown;
        output_tokens: unknown;
        cache_read_tokens: unknown;
        cache_write_tokens: unknown;
        baseline_input: unknown;
        baseline_output: unknown;
        baseline_cache_read: unknown;
        baseline_cache_write: unknown;
      }[]
    >(
      `
      SELECT
        s.id AS session_id,
        s.started_at AS started_at,
        s.billing_mode AS billing_mode,
        s.harness AS harness,
        tu.model AS model,
        tu.input_tokens AS input_tokens,
        tu.output_tokens AS output_tokens,
        tu.cache_read_tokens AS cache_read_tokens,
        tu.cache_write_tokens AS cache_write_tokens,
        tu.baseline_input AS baseline_input,
        tu.baseline_output AS baseline_output,
        tu.baseline_cache_read AS baseline_cache_read,
        tu.baseline_cache_write AS baseline_cache_write
      FROM token_usage tu
      JOIN sessions s ON s.id = tu.session_id
      WHERE s.started_at >= $1
      ORDER BY s.started_at ASC, tu.model ASC
    `,
      cutoffIso
    )
  );
  const out: MeteredUsageRow[] = [];
  for (const row of rows) {
    const billingMode = resolveBillingMode({
      billingMode: row.billing_mode,
      harness: row.harness,
    });
    if (!isMeteredApi(billingMode)) {
      continue;
    }

    out.push({
      sessionId: row.session_id,
      model: row.model,
      startedAt: row.started_at,
      billingMode,
      inputTokens: addStorageTokenCounts(
        row.input_tokens,
        row.baseline_input,
        "metered.input"
      ),
      outputTokens: addStorageTokenCounts(
        row.output_tokens,
        row.baseline_output,
        "metered.output"
      ),
      cacheReadTokens: addStorageTokenCounts(
        row.cache_read_tokens,
        row.baseline_cache_read,
        "metered.cache_read"
      ),
      cacheWriteTokens: addStorageTokenCounts(
        row.cache_write_tokens,
        row.baseline_cache_write,
        "metered.cache_write"
      ),
    });
  }
  return out;
}
