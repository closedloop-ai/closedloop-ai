import type { AgentSessionUsageSummary } from "@repo/api/src/types/agent-session";
import { AgentSessionUsageAttribution } from "@repo/api/src/types/agent-session-usage-attribution";
import { AgentSessionComparisonMode } from "@repo/api/src/types/agent-session-usage-comparison";
import { SessionListField } from "@repo/api/src/types/list-query-fields";
import type { SessionCostAggregate } from "@repo/api/src/types/session-cost-aggregate";
import { sumSessionTokenCounters } from "@repo/api/src/utils/session-token-total";
import {
  foldUsageComparison,
  type PriorUsageFigures,
  resolvePriorUsageWindow,
  type UsageComparisonWindow,
} from "@repo/api/src/utils/session-usage-comparison";
import { withDb } from "@repo/database";
import {
  createDbAcquisitionBudget,
  withDbAcquisitionBudget,
} from "@repo/database/acquisition-budget";
import { log } from "@repo/observability/log";
import { emitTelemetryMetric } from "@repo/observability/telemetry/metrics";
import type { LimitFunction } from "p-limit";
import {
  type AttributionLenses,
  aggregateSessionAttributionLenses,
} from "@/lib/agent-session-attribution";
import {
  type AttributionSessionRecords,
  readSessionAttributionBranchIds,
} from "@/lib/agent-session-attribution-read";
import { createDbFanoutLimiter } from "@/lib/db-fanout";
import { toNumber } from "@/lib/prisma-number";
import {
  collectDeliveryPrScope,
  foldDeliverySummaryMetricsWithPrior,
  toDeliverySummaryFields,
} from "./delivery-metrics";
import { buildLastSyncTargetsQuery } from "./last-sync-targets";
import { resolveLocPerDollarCostBasis } from "./loc-per-dollar-basis";
import { foldLocPerDollarCoverage } from "./loc-per-dollar-coverage";
import {
  addPopulationExtraToGroups,
  addPopulationExtraToLedgers,
  addPopulationExtraToSums,
  type PopulationExtraUsage,
  readPopulationExtraUsage,
} from "./logical-session-summary-usage";
import { buildModelFilterOptions } from "./model-filter-options";
import type { SessionsPenseroPointsReader } from "./pensero-points-per-dollar";
import { buildProjectFacetOptions } from "./project-facet-options";
import { toLastSyncTarget, toViewerScope } from "./project-resolution";
import type { SessionUsageInput } from "./records";
import { readInWindowEstimatedCost } from "./session-in-window-cost";
import {
  SESSIONS_DASHBOARD_QUERY_LATENCY_METRIC,
  SESSIONS_LOC_PER_DOLLAR_COVERAGE_METRIC,
} from "./session-read-metrics";
import {
  compileSessionSummaryCohorts,
  type SessionSummaryCohort,
  type SessionSummaryCohorts,
  sessionSummaryCohortRecordRows,
  sessionSummaryCohortRecords,
} from "./session-summary-cohort";
import {
  readSessionSummaryCostLedgers,
  readSessionSummaryGroups,
  readSessionSummaryTokenUsageByModel,
  readSessionSummaryTotals,
  SessionSummaryGroupColumn,
} from "./session-summary-sql";
import { readPriorUsageFigures } from "./usage-comparison";
import { splitSessionCost } from "./usage-cost-split";
import {
  buildUsageByHarness,
  buildUsageByModel,
  buildUsageByRepository,
  buildUsageByUser,
} from "./usage-facet-projections";
import { readUsageGroupsByAssignee } from "./usage-owner-groups";
import { buildUsageOwnerMap } from "./usage-owner-lookup";

export async function buildUsageSummary(
  input: SessionUsageInput,

  readPenseroPointsPerDollar?: SessionsPenseroPointsReader
): Promise<AgentSessionUsageSummary> {
  const startedAtMs = Date.now();

  const { cohort, excluding } = await compileSessionSummaryCohorts(input);

  const cohortRecords = sessionSummaryCohortRecords(cohort);

  const limiter = createDbFanoutLimiter();

  const publishAttributionLenses =
    input.filters.attribution !== AgentSessionUsageAttribution.Omit;

  const readStageOne = () => {
    const facets = readProjectAndOwnerFacets(
      input.organizationId,
      excluding,
      limiter
    );
    const leaves = readSummaryLeaves(input, cohort, excluding, limiter);

    const attribution = readUsageAttribution({
      organizationId: input.organizationId,
      records: sessionSummaryCohortRecordRows(input.organizationId, cohort),
      limiter,
      publishLenses: publishAttributionLenses,
      needsBranchIds: readPenseroPointsPerDollar !== undefined,
    });
    return Promise.all([leaves, attribution, facets]);
  };

  let stageOne: Awaited<ReturnType<typeof readStageOne>>;
  let mergedRowExtras: MergedRowExtraUsage;
  if (
    isPopulationExtraUsageEarly(publishAttributionLenses, cohort, excluding)
  ) {
    [stageOne, mergedRowExtras] = await withDbAcquisitionBudget(async () => {
      const stage = readStageOne();

      const stageOneFailed = new AbortController();
      const early = readPopulationExtraUsage(
        input.organizationId,
        cohort,
        limiter,
        stageOneFailed.signal
      );

      early.catch(ignoreRejection);
      const stageRows = await stage.catch((error: unknown) => {
        stageOneFailed.abort();
        throw error;
      });
      return [
        stageRows,
        {
          population: await early,
          owner: null,
          harness: null,
          repository: null,
        },
      ] as const;
    }, createDbAcquisitionBudget());
  } else {
    stageOne = await readStageOne();
    mergedRowExtras = await readMergedRowExtraUsage(
      input.organizationId,
      cohort,
      excluding,
      limiter
    );
  }
  const [summaryRows, attribution, [byProject, byUserGroup]] = stageOne;
  const {
    population: populationExtra,
    owner: ownerFacetExtra,
    harness: harnessFacetExtra,
    repository: repositoryFacetExtra,
  } = mergedRowExtras;
  const [
    storedAggregate,
    byModelGroup,
    harnessGroups,
    repositoryGroups,
    storedCostsByLedger,
    primaryModelGroups,
    lastSyncTargets,
  ] = summaryRows;
  const ownerExtra = ownerFacetExtra ?? populationExtra;
  const harnessExtra = harnessFacetExtra ?? populationExtra;
  const repositoryExtra = repositoryFacetExtra ?? populationExtra;
  const aggregate = {
    ...storedAggregate,
    _sum: addPopulationExtraToSums(storedAggregate._sum, populationExtra),
  };
  const costsByLedger = addPopulationExtraToLedgers(
    storedCostsByLedger,
    populationExtra
  );

  const priorWindow =
    input.filters.comparison === AgentSessionComparisonMode.Prior
      ? resolvePriorUsageWindow(input.filters.startDate, input.filters.endDate)
      : null;

  const [
    costSplit,
    deliveryScope,
    usersById,
    priorFigures,
    inWindowEstimatedCost,
  ] = await Promise.all([
    splitSessionCost(costsByLedger),

    collectDeliveryPrScope(input, cohortRecords, priorWindow, limiter),
    buildUsageOwnerMap(input.organizationId, byUserGroup),
    readOptionalPriorFigures(input, priorWindow),
    // ISS-14615: the Estimated session cost card's in-window spend, on the
    // same limiter as every other read this request issues.
    limiter(() => readOptionalInWindowEstimatedCost(input, cohort)),
  ]);
  const locPerDollarBasis = resolveLocPerDollarCostBasis(costSplit);
  const { metrics: deliveryMetrics, priorMergedPrCount } =
    foldDeliverySummaryMetricsWithPrior(
      deliveryScope,
      priorWindow,
      locPerDollarBasis.costUsd
    );

  const penseroPointsPerDollar = readPenseroPointsPerDollar
    ? await readPenseroPointsPerDollar(
        attribution.branchArtifactIds,
        locPerDollarBasis.costUsd
      )
    : null;

  const locPerDollarCoverage = deliveryScope.coverageProbed
    ? foldLocPerDollarCoverage(deliveryScope.coverageCounts, {
        denominatorSessionCount: aggregate._count._all,
        costBasisCoveredUsd: locPerDollarBasis.costUsd,
        costBasisExcludedUsd: locPerDollarBasis.excludedUsd,
      })
    : undefined;
  if (locPerDollarCoverage) {
    emitTelemetryMetric({
      metric: SESSIONS_LOC_PER_DOLLAR_COVERAGE_METRIC,
      organizationId: input.organizationId,
      viewerScope: toViewerScope(input.filters),
      coverageState: locPerDollarCoverage.state,
      costBasis: locPerDollarBasis.basis,
      numeratorSessionCount: locPerDollarCoverage.numeratorSessionCount,
      denominatorSessionCount: locPerDollarCoverage.denominatorSessionCount,
      excludedSessionCount: locPerDollarCoverage.excludedSessionCount,
      costBasisCoveredUsd: locPerDollarCoverage.costBasisCoveredUsd,
      costBasisExcludedUsd: locPerDollarCoverage.costBasisExcludedUsd,
    });
  }

  const comparison =
    priorWindow && priorFigures
      ? foldUsageComparison({
          current: {
            totalSessions: aggregate._count._all,

            totalTokens: sumSessionTokenCounters({
              input: toNumber(aggregate._sum.inputTokens),
              output: toNumber(aggregate._sum.outputTokens),
              cacheRead: toNumber(aggregate._sum.cacheReadTokens),
              cacheWrite: toNumber(aggregate._sum.cacheWriteTokens),
            }),
            meteredEstimatedCost: costSplit.meteredEstimatedCost,
            apiEstimatedCost: costSplit.apiEstimatedCost,

            totalEstimatedCost: costSplit.totalEstimatedCost,
            mergedPrCount: deliveryMetrics.mergedPrCount,
          },
          prior: priorFigures,
          priorMergedPrCount,
          priorWindow,
        })
      : undefined;

  const byUser = buildUsageByUser(
    addPopulationExtraToGroups(
      byUserGroup,
      ownerExtra,
      (group, extra) => group.userId === extra.assigneeId
    ),
    usersById
  );
  const byModel = buildUsageByModel(byModelGroup);

  const modelFilterOptions = buildModelFilterOptions(
    primaryModelGroups.map(({ key, _count }) => ({ model: key, _count }))
  );

  const byHarness = buildUsageByHarness(
    addPopulationExtraToGroups(
      harnessGroups,
      harnessExtra,
      (group, extra) => group.key === extra.harness
    ).flatMap(({ key, ...group }) =>
      key === null ? [] : [{ harness: key, ...group }]
    )
  );
  const byRepository = buildUsageByRepository(
    addPopulationExtraToGroups(
      repositoryGroups,
      repositoryExtra,
      (group, extra) => group.key === extra.repositoryFullName
    ).map(({ key, ...group }) => ({
      repositoryFullName: key,
      ...group,
    }))
  );
  const summary: AgentSessionUsageSummary = {
    viewerScope: toViewerScope(input.filters),
    totalSessions: aggregate._count._all,
    earliestSessionAt: aggregate._min?.sessionStartedAt?.toISOString() ?? null,
    latestSessionAt: aggregate._max?.sessionStartedAt?.toISOString() ?? null,
    totalInputTokens: toNumber(aggregate._sum.inputTokens),
    totalOutputTokens: toNumber(aggregate._sum.outputTokens),
    totalCacheReadTokens: toNumber(aggregate._sum.cacheReadTokens),
    totalCacheWriteTokens: toNumber(aggregate._sum.cacheWriteTokens),
    inWindowEstimatedCost,

    ...costSplit,

    ...toDeliverySummaryFields(deliveryMetrics, locPerDollarBasis),

    ...(penseroPointsPerDollar === null ? {} : { penseroPointsPerDollar }),

    ...(locPerDollarCoverage
      ? { mergedLocPerDollarCoverage: locPerDollarCoverage }
      : {}),
    byUser,
    ...(attribution.lenses.byBranch.length > 0
      ? { byBranch: attribution.lenses.byBranch }
      : {}),
    ...(attribution.lenses.byPr.length > 0
      ? { byPr: attribution.lenses.byPr }
      : {}),
    byModel,
    modelFilterOptions,
    byHarness,
    byRepository,
    byProject,
    lastSyncTargets: lastSyncTargets.map(toLastSyncTarget),

    ...(comparison ? { comparison } : {}),
  };

  emitTelemetryMetric({
    metric: SESSIONS_DASHBOARD_QUERY_LATENCY_METRIC,
    organizationId: input.organizationId,
    viewerScope: toViewerScope(input.filters),
    value: Date.now() - startedAtMs,
  });

  return summary;
}

async function readOptionalPriorFigures(
  input: SessionUsageInput,
  priorWindow: UsageComparisonWindow | null
): Promise<PriorUsageFigures | undefined> {
  if (!priorWindow) {
    return undefined;
  }
  try {
    return await readPriorUsageFigures({ input, priorWindow });
  } catch (error) {
    log.error("Sessions usage prior-period comparison failed", {
      organizationId: input.organizationId,
      priorStartDate: priorWindow.startDate,
      priorEndDate: priorWindow.endDate,
      error: error instanceof Error ? error.message : String(error),
    });
    return undefined;
  }
}

/**
 * ISS-14615: the in-window spend is its own failure domain, like the prior
 * comparison above: a failed read omits the field, which the card renders as
 * the shared unavailable state, and the summary that already succeeded ships.
 */
async function readOptionalInWindowEstimatedCost(
  input: SessionUsageInput,
  cohort: SessionSummaryCohort
): Promise<SessionCostAggregate | undefined> {
  try {
    return await readInWindowEstimatedCost(
      input.organizationId,
      cohort,
      input.filters
    );
  } catch (error) {
    log.error("Sessions usage in-window estimated cost failed", {
      organizationId: input.organizationId,
      startDate: input.filters.startDate,
      endDate: input.filters.endDate,
      error: error instanceof Error ? error.message : String(error),
    });
    return undefined;
  }
}

const NO_ATTRIBUTION_LENSES: AttributionLenses = { byBranch: [], byPr: [] };

async function readUsageAttribution(input: {
  organizationId: string;
  records: AttributionSessionRecords;
  limiter: LimitFunction;
  publishLenses: boolean;
  needsBranchIds: boolean;
}): Promise<{
  lenses: AttributionLenses;
  branchArtifactIds: readonly string[];
}> {
  if (input.publishLenses) {
    const lenses = await aggregateSessionAttributionLenses(
      input.organizationId,
      input.records,
      input.limiter
    );
    return {
      lenses,
      branchArtifactIds: lenses.byBranch.map(
        (branch) => branch.branchArtifactId
      ),
    };
  }
  if (!input.needsBranchIds) {
    return { lenses: NO_ATTRIBUTION_LENSES, branchArtifactIds: [] };
  }
  return {
    lenses: NO_ATTRIBUTION_LENSES,
    branchArtifactIds: await readSessionAttributionBranchIds(
      input.organizationId,
      input.records,
      input.limiter
    ),
  };
}

function readFacetExtraUsage(
  organizationId: string,
  facetCohort: SessionSummaryCohort,
  cohort: SessionSummaryCohort,
  limiter: LimitFunction
): Promise<PopulationExtraUsage[] | null> {
  return facetCohort === cohort
    ? Promise.resolve(null)
    : readPopulationExtraUsage(organizationId, facetCohort, limiter);
}

function readProjectAndOwnerFacets(
  organizationId: string,
  excluding: SessionSummaryCohorts["excluding"],
  limiter: LimitFunction
) {
  return Promise.all([
    buildProjectFacetOptions(
      organizationId,
      excluding(SessionListField.ProjectIds).idSql,
      limiter
    ),

    readUsageGroupsByAssignee(excluding(SessionListField.User), limiter),
  ]);
}

function isPopulationExtraUsageEarly(
  publishAttributionLenses: boolean,
  cohort: SessionSummaryCohort,
  excluding: SessionSummaryCohorts["excluding"]
): boolean {
  return (
    !publishAttributionLenses &&
    excluding(SessionListField.User) === cohort &&
    excluding(SessionListField.Harness) === cohort &&
    excluding(SessionListField.Repo) === cohort
  );
}

function readSummaryLeaves(
  input: SessionUsageInput,
  cohort: SessionSummaryCohort,
  excluding: SessionSummaryCohorts["excluding"],
  limiter: LimitFunction
) {
  return withDbAcquisitionBudget(() =>
    Promise.all([
      limiter(() => readSessionSummaryTotals(cohort)),
      limiter(() => readSessionSummaryTokenUsageByModel(cohort)),
      limiter(() =>
        readSessionSummaryGroups(
          excluding(SessionListField.Harness),
          SessionSummaryGroupColumn.Harness
        )
      ),
      limiter(() =>
        readSessionSummaryGroups(
          excluding(SessionListField.Repo),
          SessionSummaryGroupColumn.Repository
        )
      ),

      limiter(() => readSessionSummaryCostLedgers(cohort)),

      limiter(() =>
        readSessionSummaryGroups(
          excluding(SessionListField.Model),
          SessionSummaryGroupColumn.Model
        )
      ),

      limiter(() =>
        withDb((db) =>
          db.computeTarget.findMany(buildLastSyncTargetsQuery(input))
        )
      ),
    ])
  );
}

function ignoreRejection(): void {}

type MergedRowExtraUsage = {
  population: PopulationExtraUsage[];
  owner: PopulationExtraUsage[] | null;
  harness: PopulationExtraUsage[] | null;
  repository: PopulationExtraUsage[] | null;
};

async function readMergedRowExtraUsage(
  organizationId: string,
  cohort: SessionSummaryCohort,
  excluding: SessionSummaryCohorts["excluding"],
  limiter: LimitFunction
): Promise<MergedRowExtraUsage> {
  const [population, owner, harness, repository] =
    await withDbAcquisitionBudget(() =>
      Promise.all([
        readPopulationExtraUsage(organizationId, cohort, limiter),
        readFacetExtraUsage(
          organizationId,
          excluding(SessionListField.User),
          cohort,
          limiter
        ),
        readFacetExtraUsage(
          organizationId,
          excluding(SessionListField.Harness),
          cohort,
          limiter
        ),
        readFacetExtraUsage(
          organizationId,
          excluding(SessionListField.Repo),
          cohort,
          limiter
        ),
      ])
    );
  return { population, owner, harness, repository };
}
