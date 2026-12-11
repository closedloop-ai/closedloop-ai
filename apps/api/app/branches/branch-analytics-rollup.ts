import { Prisma, withDb } from "@repo/database";
import {
  setAppSpanAttributes,
  withAppSpan,
} from "@repo/observability/tracing/spans";
import { selectIncompleteMaterializedSessions } from "./branch-analytics-rollup-completeness";
import {
  BRANCH_ANALYTICS_ROLLUP_DUE_INTERVAL_MS,
  BRANCH_ANALYTICS_ROLLUP_LAG_CEILING_MS,
  BRANCH_ANALYTICS_ROLLUP_MAX_STALENESS_MS,
  BRANCH_ANALYTICS_ROLLUP_SOURCE,
  type BranchAnalyticsRollupAggregateRow,
  type BranchAnalyticsRollupBatchSummary,
  type BranchAnalyticsRollupDateWindow,
  type BranchAnalyticsRollupDueSummary,
  type BranchAnalyticsRollupFailureCategory,
  type BranchAnalyticsRollupOrganizationFailure,
  type BranchAnalyticsRollupOrganizationRow,
  type BranchAnalyticsRollupReadClient,
  type BranchAnalyticsRollupReadResult,
  BranchAnalyticsRollupReadStatus,
  BranchAnalyticsRollupState,
  type BranchAnalyticsRollupStateRow,
  BranchAnalyticsRollupUnavailableReason,
  type BranchAnalyticsRollupWriteClient,
  type BranchAnalyticsSessionRollupRefreshSummary,
  type RefreshBranchAnalyticsRollupBatchInput,
  type RefreshBranchAnalyticsSessionRollupsInput,
  type RefreshDueBranchAnalyticsRollupsInput,
} from "./branch-analytics-rollup-contract";
import { classifyBranchAnalyticsRollupFailure } from "./branch-analytics-rollup-failure";
import { readSourceWatermarkAndRefreshBatch } from "./branch-analytics-rollup-refresh-reads";
import {
  drainBranchAnalyticsRollupUnavailable,
  reportBranchAnalyticsRollupUnavailable,
} from "./branch-analytics-rollup-unavailable-telemetry";
import {
  branchAnalyticsRollupBucketPartsSql,
  branchAnalyticsRollupEdgePartsSql,
  planBranchAnalyticsRollupWindow,
} from "./branch-analytics-rollup-window";
import {
  deleteBranchAnalyticsSessionRollups,
  recordBranchAnalyticsRollupFailure,
  upsertBranchAnalyticsRollupState,
  upsertBranchAnalyticsSessionRollups,
} from "./branch-analytics-rollup-write";

export async function readMaterializedBranchEventAggregates(
  db: BranchAnalyticsRollupReadClient,
  organizationId: string,
  sessionIds: readonly string[],
  dateWindow: BranchAnalyticsRollupDateWindow | undefined,
  now = new Date()
): Promise<BranchAnalyticsRollupReadResult> {
  drainBranchAnalyticsRollupUnavailable();
  if (sessionIds.length === 0) {
    return { status: BranchAnalyticsRollupReadStatus.Available, rows: [] };
  }
  const result = await withAppSpan(
    "branches.analytics.rollup.read",
    async () =>
      readMaterializedBranchEventAggregatesWithSpan(
        db,
        organizationId,
        sessionIds,
        dateWindow,
        now
      ),
    {
      "branches.analytics.rollup.read.session_count": sessionIds.length,
      "branches.analytics.rollup.read.source": BRANCH_ANALYTICS_ROLLUP_SOURCE,
    }
  );
  if (result.status === BranchAnalyticsRollupReadStatus.Unavailable) {
    reportBranchAnalyticsRollupUnavailable(organizationId, result.reason, {
      sessionCount: sessionIds.length,
      windowed: isWindowedRead(dateWindow),
      ...rollupStateFreshness(result.state, now),
    });
  }
  return result;
}

export async function readBranchAnalyticsRollupAsOf(
  db: BranchAnalyticsRollupReadClient,
  organizationId: string,
  sessionIds: readonly string[],
  now: Date
): Promise<Date | undefined> {
  const state = await readBranchAnalyticsRollupState(db, organizationId);
  const availability = evaluateRollupAvailability(state, now);
  if (
    availability.status === BranchAnalyticsRollupReadStatus.Unavailable ||
    !state?.asOf
  ) {
    return;
  }
  const incomplete = await selectIncompleteMaterializedSessions(db, {
    organizationId,
    sessionIds,
    asOf: state.asOf,
  });
  return incomplete.length > 0 ? undefined : state.asOf;
}

export async function refreshBranchAnalyticsRollupBatch(
  input: RefreshBranchAnalyticsRollupBatchInput
): Promise<BranchAnalyticsRollupBatchSummary> {
  const now = input.now ?? new Date();
  try {
    return await withDb.tx(
      (tx) =>
        refreshBranchAnalyticsRollupBatchTx(tx, {
          ...input,
          now,
        }),
      {
        maxWait: BRANCH_ANALYTICS_ROLLUP_TX_MAX_WAIT_MS,
        timeout: BRANCH_ANALYTICS_ROLLUP_TX_TIMEOUT_MS,
      }
    );
  } catch (error) {
    await recordBranchAnalyticsRollupFailureBestEffort(
      input.organizationId,
      error,
      now
    );
    throw error;
  }
}

export async function refreshDueBranchAnalyticsRollups(
  input: RefreshDueBranchAnalyticsRollupsInput = {}
): Promise<BranchAnalyticsRollupDueSummary> {
  const now = input.now ?? new Date();
  const organizationLimit = normalizeLimit(
    input.organizationLimit,
    BRANCH_ANALYTICS_ROLLUP_MAX_ORGANIZATION_LIMIT,
    BRANCH_ANALYTICS_ROLLUP_DEFAULT_ORGANIZATION_LIMIT
  );
  const duePage = await selectDueBranchAnalyticsRollupOrganizations(
    now,
    organizationLimit + 1
  );
  const organizationLimitReached = duePage.length > organizationLimit;
  const organizations = duePage.slice(0, organizationLimit);
  const backlog = measureDueSelectionBacklog(organizations, now);
  setAppSpanAttributes({
    "branches.analytics.rollup.refresh.never_rolled_up_organizations":
      backlog.neverRolledUpOrganizations,
    ...(backlog.oldestDueAsOfAgeMs === null
      ? {}
      : {
          "branches.analytics.rollup.refresh.oldest_due_as_of_age_ms":
            backlog.oldestDueAsOfAgeMs,
        }),
  });
  const summaries: BranchAnalyticsRollupBatchSummary[] = [];
  const deadline = Date.now() + BRANCH_ANALYTICS_ROLLUP_DUE_BUDGET_MS;
  let failedOrganizations = 0;
  let budgetExhausted = false;
  const failureCategories = new Set<BranchAnalyticsRollupFailureCategory>();
  const failures: BranchAnalyticsRollupOrganizationFailure[] = [];
  for (const organization of organizations) {
    if (Date.now() >= deadline) {
      budgetExhausted = true;
      break;
    }
    try {
      summaries.push(
        await refreshBranchAnalyticsRollupBatch({
          organizationId: organization.organizationId,
          sessionLimit: input.sessionLimit,
          now,
        })
      );
    } catch (error) {
      failedOrganizations += 1;
      const failureCategory = classifyBranchAnalyticsRollupFailure(error);
      failureCategories.add(failureCategory);
      if (failures.length < BRANCH_ANALYTICS_ROLLUP_REPORTED_FAILURE_LIMIT) {
        failures.push({
          organizationId: organization.organizationId,
          failureCategory,
        });
      }
      setAppSpanAttributes({
        "branches.analytics.rollup.refresh.failed_organizations":
          failedOrganizations,
        "branches.analytics.rollup.refresh.failure_categories": [
          ...failureCategories,
        ]
          .sort()
          .join(","),
      });
    }
  }
  return summarizeDueRefresh({
    backlog,
    budgetExhausted,
    failedOrganizations,
    failureCategories: [...failureCategories].sort(),
    failures,
    organizationLimitReached,
    organizations: organizations.length,
    summaries,
  });
}

export async function refreshBranchAnalyticsSessionRollupsTx(
  tx: BranchAnalyticsRollupWriteClient,
  input: RefreshBranchAnalyticsSessionRollupsInput
): Promise<BranchAnalyticsSessionRollupRefreshSummary> {
  const sessionArtifactIds = distinctValues(input.sessionArtifactIds);
  if (sessionArtifactIds.length === 0) {
    return { deletedRows: 0, upsertedRows: 0 };
  }
  const deletedRows = await deleteBranchAnalyticsSessionRollups(
    tx,
    input.organizationId,
    sessionArtifactIds,
    input.asOf
  );
  const upsertedRows = await upsertBranchAnalyticsSessionRollups(
    tx,
    input.organizationId,
    sessionArtifactIds,
    input.asOf
  );
  return { deletedRows, upsertedRows };
}

export async function refreshBranchAnalyticsRollupBatchTx(
  tx: BranchAnalyticsRollupWriteClient,
  input: RefreshBranchAnalyticsRollupBatchInput & { now: Date }
): Promise<BranchAnalyticsRollupBatchSummary> {
  const sessionLimit = normalizeLimit(
    input.sessionLimit,
    BRANCH_ANALYTICS_ROLLUP_MAX_SESSION_LIMIT,
    BRANCH_ANALYTICS_ROLLUP_DEFAULT_SESSION_LIMIT
  );
  const {
    sourceWatermarkEventCreatedAt,
    malformedSessionCount,
    purgedRows,
    sessionRefreshBatch,
  } = await readSourceWatermarkAndRefreshBatch(
    tx,
    input.organizationId,
    input.now,
    sessionLimit
  );
  if (malformedSessionCount > 0n) {
    setAppSpanAttributes({
      "branches.analytics.rollup.refresh.malformed_session_count": Number(
        malformedSessionCount
      ),
    });
  }
  const sessionArtifactIds = distinctValues(
    sessionRefreshBatch.map((row) => row.agentSessionId)
  );
  const sessionRefresh = await refreshBranchAnalyticsSessionRollupsTx(tx, {
    organizationId: input.organizationId,
    sessionArtifactIds,
    asOf: input.now,
  });
  const materializedThroughEventCreatedAt =
    await readMaterializedThroughEventCreatedAt(tx, input.organizationId);
  const backfillComplete =
    sessionRefreshBatch.length < sessionLimit ||
    !sessionRefreshBatch.at(-1)?.needsBackfill;
  const lagSeconds = calculateRollupLagSeconds(
    sourceWatermarkEventCreatedAt,
    materializedThroughEventCreatedAt
  );
  const nextState = resolveNextRollupState({
    backfillComplete,
    lagSeconds,
  });
  await upsertBranchAnalyticsRollupState(tx, {
    organizationId: input.organizationId,
    state: nextState,
    sourceWatermarkEventCreatedAt,
    materializedThroughEventCreatedAt,
    asOf: input.now,
    lagSeconds,
    backfillCompletedAt: backfillComplete ? input.now : null,
    receivedReconciledThrough:
      sessionRefreshBatch.length < sessionLimit ? input.now : null,
  });
  return {
    organizationId: input.organizationId,
    sessionsRefreshed: sessionArtifactIds.length,
    deletedRows: Number(purgedRows) + sessionRefresh.deletedRows,
    upsertedRows: sessionRefresh.upsertedRows,
    complete: backfillComplete,
    lagSeconds,
    sourceWatermarkEventCreatedAt,
    materializedThroughEventCreatedAt,
  };
}

async function readMaterializedBranchEventAggregatesWithSpan(
  db: BranchAnalyticsRollupReadClient,
  organizationId: string,
  sessionIds: readonly string[],
  dateWindow: BranchAnalyticsRollupDateWindow | undefined,
  now: Date
): Promise<BranchAnalyticsRollupReadResult> {
  const state = await readBranchAnalyticsRollupState(db, organizationId);
  const availability = evaluateRollupAvailability(state, now);
  setRollupAvailabilitySpanAttributes(availability, state, now);
  if (availability.status === BranchAnalyticsRollupReadStatus.Unavailable) {
    return availability;
  }
  const windowed = isWindowedRead(dateWindow);
  const asOf = state?.asOf;
  const windowPlan =
    windowed && dateWindow && asOf
      ? planBranchAnalyticsRollupWindow(dateWindow)
      : undefined;
  if (windowed && !windowPlan) {
    const result = unavailableRollupRead(
      BranchAnalyticsRollupUnavailableReason.DateWindowUnsupported,
      state
    );
    setRollupAvailabilitySpanAttributes(result, state, now);
    return result;
  }
  const incompleteSessions = asOf
    ? await selectIncompleteMaterializedSessions(db, {
        organizationId,
        sessionIds,
        asOf,
      })
    : [];
  if (incompleteSessions.length > 0) {
    const result = unavailableRollupRead(
      BranchAnalyticsRollupUnavailableReason.SessionRowsMissing,
      state
    );
    setRollupAvailabilitySpanAttributes(result, state, now);
    setAppSpanAttributes({
      "branches.analytics.rollup.read.incomplete_session_count":
        incompleteSessions.length,
    });
    return result;
  }
  const rows = await db.$queryRaw<BranchAnalyticsRollupAggregateRow[]>(
    Prisma.sql`
      WITH requested_sessions AS MATERIALIZED (
        SELECT DISTINCT unnest(
          ARRAY[${Prisma.join(sessionIds)}]::uuid[]
        ) AS id
      ),
      deduplicated_buckets AS MATERIALIZED (
        ${branchAnalyticsRollupBucketPartsSql(organizationId, windowPlan)}
        ${
          windowPlan && asOf
            ? branchAnalyticsRollupEdgePartsSql(
                organizationId,
                windowPlan,
                asOf
              )
            : Prisma.empty
        }
      )
      SELECT
        bucket."agentSessionId",
        SUM(bucket.input_tokens) AS "sumInputTokens",
        SUM(bucket.output_tokens) AS "sumOutputTokens",
        SUM(bucket.cache_read_tokens) AS "sumCacheReadTokens",
        SUM(bucket.cache_write_tokens) AS "sumCacheWriteTokens",
        SUM(bucket.estimated_cost) AS "sumEstimatedCost",
        MIN(bucket.min_input_tokens) AS "minInputTokens",
        MIN(bucket.min_output_tokens) AS "minOutputTokens",
        MIN(bucket.min_cache_read_tokens) AS "minCacheReadTokens",
        MIN(bucket.min_cache_write_tokens) AS "minCacheWriteTokens",
        MIN(bucket.min_estimated_cost) AS "minEstimatedCost",
        SUM(bucket.estimated_cost_event_count) AS "estimatedCostCount",
        SUM(bucket.event_count) AS "eventCount"
      FROM deduplicated_buckets bucket
      GROUP BY bucket."agentSessionId"
    `
  );
  setAppSpanAttributes({
    "branches.analytics.rollup.read.available": true,
    "branches.analytics.rollup.read.row_count": rows.length,
    "branches.analytics.rollup.read.windowed": windowed,
    "branches.analytics.rollup.read.window_edge_ranges":
      (windowPlan?.headRange ? 1 : 0) + (windowPlan?.tailRange ? 1 : 0),
  });
  return { status: BranchAnalyticsRollupReadStatus.Available, rows };
}

async function readBranchAnalyticsRollupState(
  db: BranchAnalyticsRollupReadClient,
  organizationId: string
): Promise<BranchAnalyticsRollupStateRow | undefined> {
  const rows = await db.$queryRaw<BranchAnalyticsRollupStateRow[]>(Prisma.sql`
    SELECT
      organization_id AS "organizationId",
      state,
      source_watermark_event_created_at AS "sourceWatermarkEventCreatedAt",
      materialized_through_event_created_at AS "materializedThroughEventCreatedAt",
      as_of AS "asOf",
      lag_seconds AS "lagSeconds",
      backfill_completed_at AS "backfillCompletedAt"
    FROM branch_analytics_rollup_states
    WHERE organization_id = ${organizationId}::uuid
  `);
  return rows.at(0);
}

function selectDueBranchAnalyticsRollupOrganizations(
  now: Date,
  limit: number
): Promise<BranchAnalyticsRollupOrganizationRow[]> {
  const staleBefore = new Date(
    now.getTime() - BRANCH_ANALYTICS_ROLLUP_DUE_INTERVAL_MS
  );
  return withDb((db) =>
    db.$queryRaw<BranchAnalyticsRollupOrganizationRow[]>(Prisma.sql`
      WITH due_state_organizations AS MATERIALIZED (
        -- ISS-10565: a failed refresh leaves as_of on the last good pass, so
        -- its failure time orders it, or it would lead every run that follows.
        SELECT
          state.organization_id,
          state.as_of,
          GREATEST(state.as_of, state.last_error_at) AS last_attempt_at
        FROM branch_analytics_rollup_states state
        WHERE state.state <> ${BranchAnalyticsRollupState.Fresh}
          OR state.backfill_completed_at IS NULL
          OR state.as_of IS NULL
          OR state.as_of < ${staleBefore}
          OR state.lag_seconds IS NULL
          OR state.lag_seconds > ${BRANCH_ANALYTICS_ROLLUP_LAG_CEILING_SECONDS}
        ORDER BY last_attempt_at ASC NULLS FIRST, state.organization_id ASC
        LIMIT ${limit}
      ),
      new_state_organizations AS MATERIALIZED (
        SELECT organization.id AS organization_id, organization.created_at
        FROM organizations organization
        WHERE NOT EXISTS (
          SELECT 1
          FROM branch_analytics_rollup_states state
          WHERE state.organization_id = organization.id
        )
        ORDER BY organization.created_at ASC, organization.id ASC
        LIMIT ${limit}
      ),
      ranked_organizations AS (
        -- NULLS FIRST is deliberate and confined to this class: a state row
        -- with no attempt is the most urgent organization that HAS state, and
        -- the class as a whole is guaranteed its share regardless.
        SELECT
          organization_id,
          as_of,
          TRUE AS has_rollup_state,
          0 AS class_order,
          ROW_NUMBER() OVER (
            ORDER BY last_attempt_at ASC NULLS FIRST, organization_id ASC
          ) AS class_rank
        FROM due_state_organizations
        UNION ALL
        SELECT
          organization_id,
          NULL::timestamp AS as_of,
          FALSE AS has_rollup_state,
          1 AS class_order,
          ROW_NUMBER() OVER (
            ORDER BY created_at ASC, organization_id ASC
          ) AS class_rank
        FROM new_state_organizations
      )
      SELECT
        organization_id AS "organizationId",
        as_of AS "asOf",
        has_rollup_state AS "hasRollupState"
      FROM ranked_organizations
      ORDER BY class_rank ASC, class_order ASC, organization_id ASC
      LIMIT ${limit}
    `)
  );
}

async function readMaterializedThroughEventCreatedAt(
  tx: BranchAnalyticsRollupReadClient,
  organizationId: string
): Promise<Date | null> {
  const rows = await tx.$queryRaw<
    {
      materializedThroughEventCreatedAt: Date | null;
    }[]
  >(Prisma.sql`
    SELECT MAX(source_max_event_created_at) AS "materializedThroughEventCreatedAt"
    FROM branch_analytics_session_rollups
    WHERE organization_id = ${organizationId}::uuid
      AND source = ${BRANCH_ANALYTICS_ROLLUP_SOURCE}
  `);
  return rows.at(0)?.materializedThroughEventCreatedAt ?? null;
}

function evaluateRollupAvailability(
  state: BranchAnalyticsRollupStateRow | undefined,
  now: Date
): BranchAnalyticsRollupReadResult {
  if (!state) {
    return unavailableRollupRead(
      BranchAnalyticsRollupUnavailableReason.Missing
    );
  }
  if (state.state === BranchAnalyticsRollupState.Error) {
    return unavailableRollupRead(
      BranchAnalyticsRollupUnavailableReason.StateError,
      state
    );
  }
  if (state.state === BranchAnalyticsRollupState.Pending) {
    return unavailableRollupRead(
      BranchAnalyticsRollupUnavailableReason.BackfillIncomplete,
      state
    );
  }
  if (state.state === BranchAnalyticsRollupState.Stale) {
    return unavailableRollupRead(
      BranchAnalyticsRollupUnavailableReason.LagExceeded,
      state
    );
  }
  if (state.state !== BranchAnalyticsRollupState.Fresh) {
    return unavailableRollupRead(
      BranchAnalyticsRollupUnavailableReason.StateError,
      state
    );
  }
  if (!state.backfillCompletedAt) {
    return unavailableRollupRead(
      BranchAnalyticsRollupUnavailableReason.BackfillIncomplete,
      state
    );
  }
  if (!state.asOf || state.asOf.getTime() < rollupStalenessFloor(now)) {
    return unavailableRollupRead(
      BranchAnalyticsRollupUnavailableReason.StaleClock,
      state
    );
  }
  const lagSeconds = normalizeLagSeconds(state.lagSeconds);
  if (lagSeconds === undefined) {
    return unavailableRollupRead(
      BranchAnalyticsRollupUnavailableReason.LagUnknown,
      state
    );
  }
  if (lagSeconds > BRANCH_ANALYTICS_ROLLUP_LAG_CEILING_SECONDS) {
    return unavailableRollupRead(
      BranchAnalyticsRollupUnavailableReason.LagExceeded,
      state
    );
  }
  return { status: BranchAnalyticsRollupReadStatus.Available, rows: [] };
}

function unavailableRollupRead(
  reason: BranchAnalyticsRollupUnavailableReason,
  state?: BranchAnalyticsRollupStateRow
): BranchAnalyticsRollupReadResult {
  return {
    status: BranchAnalyticsRollupReadStatus.Unavailable,
    reason,
    ...(state ? { state } : {}),
  };
}

function setRollupAvailabilitySpanAttributes(
  result: BranchAnalyticsRollupReadResult,
  state: BranchAnalyticsRollupStateRow | undefined,
  now: Date
): void {
  const { lagSeconds, asOfAgeMs } = rollupStateFreshness(state, now);
  const attributes: Record<string, string | number | boolean> = {
    "branches.analytics.rollup.read.available":
      result.status === BranchAnalyticsRollupReadStatus.Available,
  };
  if (result.status === BranchAnalyticsRollupReadStatus.Unavailable) {
    attributes["branches.analytics.rollup.read.unavailable_reason"] =
      result.reason;
  }
  if (lagSeconds !== undefined) {
    attributes["branches.analytics.rollup.read.lag_seconds"] = lagSeconds;
  }
  if (asOfAgeMs !== undefined) {
    attributes["branches.analytics.rollup.read.as_of_age_ms"] = asOfAgeMs;
  }
  setAppSpanAttributes(attributes);
}

function resolveNextRollupState(input: {
  backfillComplete: boolean;
  lagSeconds: number | null;
}): BranchAnalyticsRollupState {
  if (!input.backfillComplete) {
    return BranchAnalyticsRollupState.Pending;
  }
  if (input.lagSeconds === null) {
    return BranchAnalyticsRollupState.Stale;
  }
  if (input.lagSeconds <= BRANCH_ANALYTICS_ROLLUP_LAG_CEILING_SECONDS) {
    return BranchAnalyticsRollupState.Fresh;
  }
  return BranchAnalyticsRollupState.Stale;
}

function calculateRollupLagSeconds(
  sourceWatermarkEventCreatedAt: Date | null,
  materializedThroughEventCreatedAt: Date | null
): number | null {
  if (!sourceWatermarkEventCreatedAt) {
    return 0;
  }
  if (!materializedThroughEventCreatedAt) {
    return null;
  }
  const lagMs =
    sourceWatermarkEventCreatedAt.getTime() -
    materializedThroughEventCreatedAt.getTime();
  return Math.max(0, Math.ceil(lagMs / 1000));
}

function normalizeLagSeconds(value: unknown): number | undefined {
  if (typeof value === "bigint") {
    if (value > BigInt(Number.MAX_SAFE_INTEGER)) {
      return;
    }
    return value >= 0n ? Number(value) : undefined;
  }
  if (Number.isInteger(value) && Number(value) >= 0) {
    return Number(value);
  }
}

function normalizeLimit(
  value: number | undefined,
  maximum: number,
  fallback: number
): number {
  if (!Number.isSafeInteger(value)) {
    return fallback;
  }
  const safeValue = Number(value);
  return Math.min(maximum, Math.max(1, safeValue));
}

function distinctValues(values: readonly string[]): string[] {
  return [...new Set(values)];
}

async function recordBranchAnalyticsRollupFailureBestEffort(
  organizationId: string,
  error: unknown,
  now: Date
): Promise<void> {
  try {
    await recordBranchAnalyticsRollupFailure(organizationId, error, now);
  } catch {
    setAppSpanAttributes({
      "branches.analytics.rollup.refresh.failure_record_failed": true,
    });
  }
}

function rollupStalenessFloor(now: Date): number {
  return now.getTime() - BRANCH_ANALYTICS_ROLLUP_MAX_STALENESS_MS;
}

function summarizeDueRefresh(
  input: DueRefreshSummaryInput
): BranchAnalyticsRollupDueSummary {
  const { summaries } = input;
  let sessionsRefreshed = 0;
  let upsertedRows = 0;
  let completeOrganizations = 0;
  let incompleteOrganizations = 0;
  let maxLagSeconds: number | null = null;
  for (const summary of summaries) {
    sessionsRefreshed += summary.sessionsRefreshed;
    upsertedRows += summary.upsertedRows;
    if (summary.complete) {
      completeOrganizations += 1;
    } else {
      incompleteOrganizations += 1;
    }
    if (summary.lagSeconds !== null) {
      maxLagSeconds = Math.max(maxLagSeconds ?? 0, summary.lagSeconds);
    }
  }
  return {
    organizations: input.organizations,
    batches: summaries.length,
    sessionsRefreshed,
    upsertedRows,
    completeOrganizations,
    incompleteOrganizations,
    failedOrganizations: input.failedOrganizations,
    failureCategories: input.failureCategories,
    failures: input.failures,
    maxLagSeconds,
    organizationLimitReached: input.organizationLimitReached,
    budgetExhausted: input.budgetExhausted,
    oldestDueAsOfAgeMs: input.backlog.oldestDueAsOfAgeMs,
    neverRolledUpOrganizations: input.backlog.neverRolledUpOrganizations,
  };
}

function measureDueSelectionBacklog(
  organizations: readonly BranchAnalyticsRollupOrganizationRow[],
  now: Date
): DueSelectionBacklog {
  let oldestAsOfMs: number | null = null;
  let neverRolledUpOrganizations = 0;
  for (const organization of organizations) {
    if (!organization.hasRollupState) {
      neverRolledUpOrganizations += 1;
      continue;
    }
    const asOfMs = organization.asOf?.getTime();
    if (
      asOfMs === undefined ||
      !Number.isFinite(asOfMs) ||
      asOfMs > now.getTime()
    ) {
      continue;
    }
    if (oldestAsOfMs === null || asOfMs < oldestAsOfMs) {
      oldestAsOfMs = asOfMs;
    }
  }
  return {
    neverRolledUpOrganizations,
    oldestDueAsOfAgeMs:
      oldestAsOfMs === null ? null : now.getTime() - oldestAsOfMs,
  };
}

const BRANCH_ANALYTICS_ROLLUP_LAG_CEILING_SECONDS =
  BRANCH_ANALYTICS_ROLLUP_LAG_CEILING_MS / 1000;
const BRANCH_ANALYTICS_ROLLUP_DEFAULT_SESSION_LIMIT = 500;
const BRANCH_ANALYTICS_ROLLUP_MAX_SESSION_LIMIT = 50_000;
const BRANCH_ANALYTICS_ROLLUP_DEFAULT_ORGANIZATION_LIMIT = 100;
const BRANCH_ANALYTICS_ROLLUP_MAX_ORGANIZATION_LIMIT = 500;
const BRANCH_ANALYTICS_ROLLUP_DUE_BUDGET_MS = 180_000;
const BRANCH_ANALYTICS_ROLLUP_TX_MAX_WAIT_MS = 10_000;
const BRANCH_ANALYTICS_ROLLUP_TX_TIMEOUT_MS = 60_000;
const BRANCH_ANALYTICS_ROLLUP_REPORTED_FAILURE_LIMIT = 10;

type DueSelectionBacklog = {
  oldestDueAsOfAgeMs: number | null;
  neverRolledUpOrganizations: number;
};

type DueRefreshSummaryInput = {
  backlog: DueSelectionBacklog;
  budgetExhausted: boolean;
  failedOrganizations: number;
  failureCategories: BranchAnalyticsRollupFailureCategory[];
  failures: BranchAnalyticsRollupOrganizationFailure[];
  organizationLimitReached: boolean;
  organizations: number;
  summaries: readonly BranchAnalyticsRollupBatchSummary[];
};

function rollupStateFreshness(
  state: BranchAnalyticsRollupStateRow | undefined,
  now: Date
): { lagSeconds?: number; asOfAgeMs?: number } {
  const lagSeconds = normalizeLagSeconds(state?.lagSeconds);
  return {
    ...(lagSeconds === undefined ? {} : { lagSeconds }),
    ...(state?.asOf ? { asOfAgeMs: now.getTime() - state.asOf.getTime() } : {}),
  };
}

function isWindowedRead(
  dateWindow: BranchAnalyticsRollupDateWindow | undefined
): boolean {
  return Boolean(dateWindow?.startDate || dateWindow?.endDate);
}
