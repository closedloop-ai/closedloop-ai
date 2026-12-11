import {
  COST_KPI_SUB,
  comparableKpi,
  kpi,
  lifespanHistogram,
  ttmHistogram,
} from "@closedloop-ai/loops-api/insights";
import { ssotMergeRateFromCounts } from "@repo/api/src/insights/delivery-kpis/parity";
import {
  type AgentsInsightsResponse,
  type DeliveryInsightsResponse,
  type InsightsPeriod,
  KpiFormat,
  type KpiStat,
  type UtilizationInsightsResponse,
} from "@repo/api/src/types/insights";
import { median } from "@repo/api/src/utils/math";
import { fetchAgentPipelineGraph } from "@/app/insights/agent-pipeline";
import { fetchAgentsSpendBreakdowns } from "@/app/insights/agents-spend";
import {
  fetchBranchesWithoutPrBuckets,
  fetchCheckStatusBuckets,
  readDashboardBranchPopulationIds,
} from "@/app/insights/insights-branch-population";
import { fetchActivityHeatmap } from "@/app/insights/lib/activity-heatmap";
import { fetchReviewQueue } from "@/app/insights/review-backlog";
import {
  cacheTokens,
  countedTokens,
  tokenDistributionBuckets,
} from "@/app/insights/token-derivations";
import { frustrationSettingService } from "@/app/settings/frustration-setting-service";
import { isMergedPrPopulationUnmeasured } from "./delivery-measurement";
import { readDeliveryPullRequestFacts } from "./delivery-pull-request-facts";
import {
  dedupeMergedPrsWithEarliestCreation,
  mergedLocKpis,
  mergedPrLocTotals,
} from "./merged-pr-loc";
import {
  censusMergedPrVerification,
  fetchMergedPrs,
} from "./merged-pr-queries";
import {
  bucketByLabelCounts,
  bucketCountByDay,
  bucketKlocByDay,
  bucketLocByDay,
  buildPrByRepoBuckets,
  mergedStateBuckets,
} from "./service/buckets";
import {
  fetchReviewerLoad,
  resolveGitHubProvenance,
} from "./service/delivery-queries";
import {
  fetchEventTypeBuckets,
  fetchEventVolume,
  fetchToolUsageBuckets,
} from "./service/event-queries";
import { fetchFrustrationTrendSafe } from "./service/frustration-queries";
import { modelUsageSeries } from "./service/model-series";
import {
  earliestRecord,
  reportDeltaFor,
  resolvePeriodRange,
} from "./service/period";
import {
  artifactScope,
  type InsightsScopeContext,
  isOrgScope,
  sessionScopeSql,
} from "./service/scope";
import {
  fetchAgentBuckets,
  fetchSessionActivity,
  fetchSessionRollup,
  fetchToolRunsByDay,
  fetchUserBreakdown,
  sumSessionCost,
  sumToolRuns,
} from "./service/session-queries";
import {
  buildDeliveryTileAvailability,
  buildUtilizationTileAvailability,
} from "./service/tiles";
import { fetchModelUsageRows, fetchTokenTotals } from "./service/token-queries";
import { scheduleUnmeasuredDeliveryResync } from "./unmeasured-delivery-resync";

async function getDelivery(
  ctx: InsightsScopeContext,
  period: InsightsPeriod,
  now: Date = new Date()
): Promise<DeliveryInsightsResponse> {
  const range = resolvePeriodRange(period, now);
  const priorCostPromise =
    range.priorStart === null
      ? Promise.resolve(0)
      : sumSessionCost(ctx, { start: range.priorStart, end: range.priorEnd });
  const [
    merged,
    pullRequestFacts,
    cost,
    priorCost,
    earliest,
    githubProvenance,
    verificationCensus,
  ] = await Promise.all([
    fetchMergedPrs(ctx, range.start, range.end),
    readDeliveryPullRequestFacts(ctx, range),
    sumSessionCost(ctx, range.sessionsWindow),
    priorCostPromise,
    earliestRecord(ctx),
    resolveGitHubProvenance(ctx),
    censusMergedPrVerification(ctx, range.start, range.end),
  ]);
  const {
    merged: mergedCount,
    closedUnmerged: closedCount,
    priorMerged: priorMergedCount,
  } = pullRequestFacts;
  const reportDelta = reportDeltaFor(range, earliest);

  const dedupedMerged = dedupeMergedPrsWithEarliestCreation(merged);

  const ttms = dedupedMerged
    .filter((pr) => pr.mergedAt)
    .map(
      (pr) =>
        (pr.mergedAt as Date).getTime() - pr.branchArtifact.createdAt.getTime()
    )
    .filter((ms) => ms >= 0);
  if (isMergedPrPopulationUnmeasured(verificationCensus)) {
    scheduleUnmeasuredDeliveryResync(ctx.organizationId);
  }
  const branchPopulationIds = await readDashboardBranchPopulationIds(
    ctx.organizationId,
    { period, now }
  );
  const [branchesWithoutPr, checkStatus] = await Promise.all([
    fetchBranchesWithoutPrBuckets(branchPopulationIds, artifactScope(ctx)),
    isOrgScope(ctx)
      ? fetchCheckStatusBuckets(ctx.organizationId, branchPopulationIds)
      : Promise.resolve(undefined),
  ]);
  const {
    kloc,
    loc,
    mergedKloc,
    mergedLoc,
    prsWithoutLoc,
    prsScanned,
    prSize,
  } = mergedLocKpis(
    mergedPrLocTotals(dedupedMerged),
    pullRequestFacts,
    comparableDelta(
      reportDelta,
      pullRequestFacts.medianSize,
      pullRequestFacts.prior?.medianSize ?? null
    )
  );
  const mergeRate = ssotMergeRateFromCounts(mergedCount, closedCount);
  const priorMergeRate = pullRequestFacts.prior
    ? ssotMergeRateFromCounts(
        pullRequestFacts.prior.merged,
        pullRequestFacts.prior.closedUnmerged
      )
    : null;

  const kpis: KpiStat[] = [
    comparableKpi(
      "merged",
      "Merged PRs",
      mergedCount,
      KpiFormat.Number,
      "PRs merged in range",
      reportDelta(mergedCount, priorMergedCount)
    ),
    comparableKpi(
      "mergedCount",
      "Merged PRs",
      mergedCount,
      KpiFormat.Number,
      "PRs merged in range",
      reportDelta(mergedCount, priorMergedCount),
      true
    ),
    kpi(
      "ttm",
      "Median time to merge",
      median(ttms) ?? 0,
      KpiFormat.Duration,
      "branch created → merged"
    ),
    kloc,
    loc,
    mergedKloc,
    mergedLoc,
    prsWithoutLoc,
    prsScanned,
    comparableKpi(
      "cost",
      "Cost",
      cost,
      KpiFormat.Currency,
      COST_KPI_SUB,
      reportDelta(cost, priorCost)
    ),
    comparableKpi(
      "merge-rate",
      "Merge rate",
      mergeRate,
      KpiFormat.Percent,
      "of decided PRs (merged + closed)",
      comparableDelta(reportDelta, mergeRate, priorMergeRate)
    ),
    prSize,
  ];

  return {
    kpis,
    tileAvailability: buildDeliveryTileAvailability({
      checkStatusAvailable: Boolean(checkStatus),
      hasDecidedPrCohort: mergedCount + closedCount > 0,
      hasTtmEvidence: ttms.length > 0,
    }),
    ...(githubProvenance ? { githubProvenance } : {}),
    charts: {
      prTrend: bucketCountByDay(
        dedupedMerged
          .filter((pr) => pr.mergedAt)
          .map((pr) => pr.mergedAt as Date),
        range.trendStart,
        range.elapsedEnd,
        { key: "merged", label: "Merged PRs" },
        ctx.timeZone
      ),
      klocTrend: bucketKlocByDay(
        dedupedMerged,
        range.trendStart,
        range.elapsedEnd,
        ctx.timeZone
      ),
      locTrend: bucketLocByDay(
        dedupedMerged,
        range.trendStart,
        range.elapsedEnd,
        ctx.timeZone
      ),
      prByRepo: bucketByLabelCounts(
        buildPrByRepoBuckets(dedupedMerged, merged)
      ),
      meanTimeToMerge: ttmHistogram(ttms),
      prByState: mergedStateBuckets(mergedCount),
      branchLifespan: lifespanHistogram(ttms),
      branchesWithoutPr,
      ...(checkStatus ? { checkStatus } : {}),
    },
  };
}

async function getUtilization(
  ctx: InsightsScopeContext,
  period: InsightsPeriod,
  now: Date = new Date()
): Promise<UtilizationInsightsResponse> {
  const range = resolvePeriodRange(period, now);
  const [
    sessionRollup,
    eventVolume,
    eventsByType,
    reviewQueueSnapshot,
    reviewerLoad,
    userBreakdown,
    eventActivity,
    activityHeatmap,
    earliest,
    githubProvenance,
    priorSessionRollup,
    priorEventsByType,
  ] = await Promise.all([
    fetchSessionRollup(ctx, range.sessionsWindow),
    fetchEventVolume(ctx, range.trendStart, range.elapsedEnd, ctx.timeZone),
    fetchEventTypeBuckets(ctx, range.start, range.end),
    fetchReviewQueue(ctx),
    isOrgScope(ctx) ? fetchReviewerLoad(ctx, range.start, range.end) : [],
    isOrgScope(ctx) ? fetchUserBreakdown(ctx, range.start, range.end) : [],
    fetchSessionActivity(ctx, range.trendStart, range.elapsedEnd),
    fetchActivityHeatmap(
      sessionScopeSql(ctx),
      ctx.timeZone,
      range.trendStart,
      range.elapsedEnd
    ),
    earliestRecord(ctx),
    resolveGitHubProvenance(ctx),
    range.priorStart === null
      ? Promise.resolve(null)
      : fetchSessionRollup(ctx, {
          start: range.priorStart,
          end: range.priorEnd,
        }),
    range.priorStart === null
      ? Promise.resolve(null)
      : fetchEventTypeBuckets(ctx, range.priorStart, range.priorEnd),
  ]);
  const reportDelta = reportDeltaFor(range, earliest);
  const reviewQueue = reviewQueueSnapshot.buckets;
  const backlog = reviewQueueSnapshot.backlog;

  const currentSessionCount = sessionRollup.sessionCount;
  const priorSessionCount = priorSessionRollup?.sessionCount ?? 0;
  const runtimeMs = sessionRollup.runtimeMs;
  const eventCount = sumBuckets(eventsByType);

  const kpis: KpiStat[] = [
    comparableKpi(
      "sessions",
      "Sessions",
      currentSessionCount,
      KpiFormat.Number,
      "agent sessions run",
      reportDelta(currentSessionCount, priorSessionCount)
    ),
    comparableKpi(
      "runtime",
      "Agent runtime",
      runtimeMs,
      KpiFormat.Duration,
      "hours of agent execution",
      comparableDelta(
        reportDelta,
        runtimeMs,
        priorSessionRollup?.runtimeMs ?? null
      )
    ),
    kpi(
      "backlog",
      "Review backlog",
      backlog,
      KpiFormat.Number,
      "open PRs awaiting review"
    ),
    comparableKpi(
      "events",
      "Events",
      eventCount,
      KpiFormat.Number,
      "captured events",
      comparableDelta(
        reportDelta,
        eventCount,
        priorEventsByType ? sumBuckets(priorEventsByType) : null
      )
    ),
  ];

  return {
    kpis,
    tileAvailability: buildUtilizationTileAvailability({
      isOrg: isOrgScope(ctx),
    }),
    ...(githubProvenance ? { githubProvenance } : {}),
    charts: {
      eventActivity,
      activityHeatmap,
      eventVolume,
      eventsByType,
      sessionsByStatus: sessionRollup.statusBuckets,
      ...(isOrgScope(ctx) ? { userBreakdown } : {}),
      ...(isOrgScope(ctx) ? { reviewerLoad } : {}),
      reviewQueue,
    },
  };
}

async function getAgents(
  ctx: InsightsScopeContext,
  period: InsightsPeriod,
  now: Date = new Date()
): Promise<AgentsInsightsResponse> {
  const range = resolvePeriodRange(period, now);
  const [
    tokenTotals,
    spendBreakdowns,
    modelUsage,
    agentBuckets,
    toolUsage,
    toolRuns,
    priorToolRuns,
    toolRunsOverTime,
    agentPipeline,
    frustrationEnabled,
    earliest,
    priorTokenTotals,
  ] = await Promise.all([
    fetchTokenTotals(ctx, range.start, range.end),
    fetchAgentsSpendBreakdowns(sessionScopeSql(ctx), range.start, range.end),
    fetchModelUsageRows(ctx, range.trendStart, range.elapsedEnd, ctx.timeZone),
    fetchAgentBuckets(ctx, range.start, range.end),
    fetchToolUsageBuckets(ctx, range.start, range.end),
    sumToolRuns(ctx, range.start, range.end),
    sumToolRuns(ctx, range.priorStart, range.priorEnd),
    fetchToolRunsByDay(ctx, range.trendStart, range.elapsedEnd),
    fetchAgentPipelineGraph(sessionScopeSql(ctx), range.start, range.end),
    frustrationSettingService.isFrustrationEnabled(ctx.organizationId),
    earliestRecord(ctx),
    range.priorStart === null
      ? Promise.resolve(null)
      : fetchTokenTotals(ctx, range.priorStart, range.priorEnd),
  ]);
  const frustrationTrend = frustrationEnabled
    ? await fetchFrustrationTrendSafe(ctx, range.trendStart, range.elapsedEnd)
    : undefined;
  const reportDelta = reportDeltaFor(range, earliest);

  const totalTokens = countedTokens(tokenTotals);
  const totalInputTokens = tokenTotals.inputTokens;
  const totalOutputTokens = tokenTotals.outputTokens;
  const totalCacheTokens = cacheTokens(tokenTotals);
  const { modelBreakdown, spendByOutcome } = spendBreakdowns;
  const modelCount = modelBreakdown.length;

  const kpis: KpiStat[] = [
    comparableKpi(
      "tokens",
      "Tokens",
      totalTokens,
      KpiFormat.Tokens,
      "consumed in range",
      comparableDelta(
        reportDelta,
        totalTokens,
        priorTokenTotals ? countedTokens(priorTokenTotals) : null
      )
    ),
    comparableKpi(
      "input-tokens",
      "Input tokens",
      totalInputTokens,
      KpiFormat.Tokens,
      "prompt tokens",
      comparableDelta(
        reportDelta,
        totalInputTokens,
        priorTokenTotals?.inputTokens ?? null
      )
    ),
    comparableKpi(
      "output-tokens",
      "Output tokens",
      totalOutputTokens,
      KpiFormat.Tokens,
      "completion tokens",
      comparableDelta(
        reportDelta,
        totalOutputTokens,
        priorTokenTotals?.outputTokens ?? null
      )
    ),
    comparableKpi(
      "cache-tokens",
      "Cache saved",
      totalCacheTokens,
      KpiFormat.Tokens,
      "cache read/write tokens",
      comparableDelta(
        reportDelta,
        totalCacheTokens,
        priorTokenTotals ? cacheTokens(priorTokenTotals) : null
      )
    ),
    kpi(
      "models",
      "Models in use",
      modelCount,
      KpiFormat.Number,
      "distinct models"
    ),
    comparableKpi(
      "tool-runs",
      "Tool runs",
      toolRuns,
      KpiFormat.Number,
      "tool invocations",
      reportDelta(toolRuns, priorToolRuns)
    ),
  ];

  const modelSeries = modelUsageSeries(
    modelUsage.rows,
    modelBreakdown,
    range.trendStart,
    range.elapsedEnd,
    modelUsage.bucketZone
  );

  return {
    kpis,
    charts: {
      modelUsageOverTime: modelSeries.spend,
      modelTokensOverTime: modelSeries.tokens,
      modelBreakdown,
      tokenDistribution: tokenDistributionBuckets(tokenTotals),
      toolUsage,
      agentsByStatus: agentBuckets.byStatus,
      agentsByType: agentBuckets.byType,
      toolRunsOverTime,
      agentPipeline,
      spendByOutcome,
      ...(frustrationTrend ? { frustrationTrend } : {}),
    },
  };
}

export const insightsService = {
  getDelivery,
  getUtilization,
  getAgents,
} as const;

function comparableDelta(
  reportDelta: (current: number, prior: number) => number | null,
  current: number | null,
  prior: number | null
): number | null {
  return current === null || prior === null
    ? null
    : reportDelta(current, prior);
}

function sumBuckets(buckets: readonly { value: number }[]): number {
  return buckets.reduce((total, bucket) => total + bucket.value, 0);
}
