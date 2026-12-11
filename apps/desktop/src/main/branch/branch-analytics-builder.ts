import {
  type BranchAnalytics,
  type BranchRow,
  encodeBranchId,
} from "@repo/api/src/types/branch";
import { BranchListPageMode } from "@repo/api/src/types/branch-list-contract";
import { canonicalSpendKpis } from "@repo/lib/branches/branch-canonical-spend-kpis";
import { selectBranchServerRows } from "@repo/lib/branches/branch-list-page";
import { isAnomalousSpendTotal } from "@repo/lib/branches/spend-kpi";
import type { SharedBranchesQuery } from "../../shared/shared-branches-contract.js";
import type { BranchCanonicalActivityRow } from "../database/branch-activity-read.js";
import type {
  readBranchAnalyticsActivitySegmentRows,
  readBranchAnalyticsLifecycleEventRows,
} from "../database/branch-analytics-phase-evidence.js";
import type { BranchKeyRow } from "../database/branch-reads.js";
import {
  type readBranchAnalyticsTokenRows,
  type readLocalBranchCommitRows,
  type readLocalBranchLinkRows,
  type readLocalBranchPrRows,
  readSessionBranchCounts,
} from "../database/branch-reads.js";
import { writePersistentLog } from "../logging/durable-log-sink.js";
import { projectBranchAnalytics } from "./branch-analytics-projection.js";
import {
  filterCanonicalDesktopCohort,
  projectDesktopCanonicalMetrics,
} from "./branch-canonical-metric-projection.js";
import { readDesktopCohortAiSpendFacts } from "./branch-cohort-cost-facts.js";
import {
  type DesktopBranchLastActiveProjection,
  projectDesktopBranchLastActive,
} from "./branch-last-active-projection.js";
import {
  branchIdsForLinks,
  projectBranchListItems,
} from "./branch-list-projection.js";
import type { CanonicalBranchMetricEventRead } from "./branch-metric-event-read.js";
import { toDesktopBranchServerPageQuery } from "./branch-server-page-query.js";
import {
  branchUsageRowFromTokenRow,
  sumStoredBranchCost,
} from "./branch-usage-projection.js";
import {
  type BranchDefaultEligibilitySnapshot,
  denominatorEligibleBranchKeys,
  filterEligibleBranchRows,
  isEligibilityCoverageCompleteForCohort,
  resolveBranchProductEligibilitySnapshot,
} from "./shared-branches-default-eligibility.js";
import {
  collectSessionIds,
  filterBranchItemsByWindow,
  filterEventRowsByEventWindow,
  isDateWindowActive,
} from "./shared-branches-window.js";

export async function buildBranchAnalyticsResult(
  prisma: Parameters<typeof readSessionBranchCounts>[0],
  linkRows: Awaited<ReturnType<typeof readLocalBranchLinkRows>>,
  prRows: Awaited<ReturnType<typeof readLocalBranchPrRows>>,
  commitRows: Awaited<ReturnType<typeof readLocalBranchCommitRows>>,
  activityRows: readonly BranchCanonicalActivityRow[],
  usageTokenRows: Awaited<ReturnType<typeof readBranchAnalyticsTokenRows>>,
  request: SharedBranchesQuery,
  metricEventRead: CanonicalBranchMetricEventRead,
  activitySegmentRows: Awaited<
    ReturnType<typeof readBranchAnalyticsActivitySegmentRows>
  >,
  lifecycleEventRows: Awaited<
    ReturnType<typeof readBranchAnalyticsLifecycleEventRows>
  >,
  eligibilitySnapshot?: BranchDefaultEligibilitySnapshot,
  operationLastActiveByBranch?: DesktopBranchLastActiveProjection
): Promise<BranchAnalytics> {
  const { requestBoundary, rows: eventRows } = metricEventRead;
  const resolvedEligibility =
    eligibilitySnapshot ?? resolveBranchProductEligibilitySnapshot(linkRows);
  const eligibleLinkRows = filterEligibleBranchRows(
    linkRows,
    resolvedEligibility
  );
  const eligiblePrRows = filterEligibleBranchRows(prRows, resolvedEligibility);
  const eligibleCommitRows = filterEligibleBranchRows(
    commitRows,
    resolvedEligibility
  );
  const lastActiveByBranch =
    operationLastActiveByBranch ??
    projectDesktopBranchLastActive(
      branchIdsForLinks(eligibleLinkRows),
      activityRows,
      eligiblePrRows,
      eligibleCommitRows,
      eligibleLinkRows
    );
  const eligibleItems = projectBranchListItems(
    eligibleLinkRows,
    eligiblePrRows,
    [],
    lastActiveByBranch
  );
  const allItems = projectBranchListItems(
    linkRows,
    prRows,
    [],
    lastActiveByBranch
  );
  const analyticsItems = filterBranchItemsByWindow(
    scopeToServerPage(eligibleItems, request, requestBoundary),
    request
  );
  const analyticsSessionIds = collectSessionIds(analyticsItems);
  const denominatorKeys = denominatorEligibleBranchKeys(resolvedEligibility);
  const denominatorIdSet = new Set(denominatorKeys.map(encodeBranchId));
  const denominatorLinkRows = linkRows.filter((row) =>
    denominatorIdSet.has(encodeBranchId(row))
  );
  const denominatorItems = filterCanonicalDesktopCohort(
    scopeToServerPage(
      allItems.filter((item) => denominatorIdSet.has(item.id)),
      request,
      requestBoundary
    ),
    request
  );
  const denominatorItemIds = new Set(denominatorItems.map((item) => item.id));
  const scopedDenominatorLinkRows = denominatorLinkRows.filter((row) =>
    denominatorItemIds.has(encodeBranchId(row))
  );
  const denominatorSessionIds = new Set(
    scopedDenominatorLinkRows.map((row) => row.sessionId)
  );
  const windowActive = isDateWindowActive(request);
  const windowedUsageRows = windowActive
    ? filterEventRowsByEventWindow(
        eventRows.filter((row) => analyticsSessionIds.has(row.sessionId)),
        request
      )
    : usageTokenRows.filter((row) => analyticsSessionIds.has(row.sessionId));

  const totalSpendUsd = sumStoredBranchCost(
    windowedUsageRows.map(branchUsageRowFromTokenRow)
  );
  if (isAnomalousSpendTotal(totalSpendUsd)) {
    writePersistentLog(
      "warn",
      "branch-analytics",
      `invalid AI-spend total ${String(totalSpendUsd)} over ${windowedUsageRows.length} usage row(s); reporting no-data`
    );
  }
  const canonicalSessionIds = [
    ...new Set([...analyticsSessionIds, ...denominatorSessionIds]),
  ];
  const [branchCountBySession, aiSpendFacts] = await Promise.all([
    readSessionBranchCounts(prisma, canonicalSessionIds, denominatorKeys),
    readDesktopCohortAiSpendFacts(
      prisma,
      branchKeyRows(filterCanonicalDesktopCohort(analyticsItems, request)),
      branchKeyRows(denominatorKeys),
      request,
      requestBoundary
    ).catch((error: unknown) => {
      writePersistentLog(
        "warn",
        "branch-analytics",
        `AI-spend fold failed (${String(error)}); reporting no cost facts`
      );
      return undefined;
    }),
  ]);
  const analytics = projectBranchAnalytics(analyticsItems);
  const canonicalMetrics = projectDesktopCanonicalMetrics(
    analyticsItems,
    eligibleLinkRows,
    eligiblePrRows,
    request,
    requestBoundary,
    eventRows,
    branchCountBySession,
    { activitySegmentRows, lifecycleEventRows },
    isEligibilityCoverageCompleteForCohort(resolvedEligibility),
    resolvedEligibility.pullRequestCoverageComplete,
    denominatorItems,
    scopedDenominatorLinkRows,
    totalSpendUsd ?? undefined,
    aiSpendFacts
  );
  analytics.canonicalMetrics = canonicalMetrics;
  const spendKpis = canonicalSpendKpis(canonicalMetrics);
  analytics.totalSpendUsd = spendKpis.totalSpendUsd;
  analytics.locPerDollar = spendKpis.locPerDollar;
  return analytics;
}

function scopeToServerPage(
  items: BranchRow[],
  request: SharedBranchesQuery,
  requestBoundary: Date
): BranchRow[] {
  if (request.pageMode !== BranchListPageMode.Server) {
    return items;
  }
  return selectBranchServerRows(
    items,
    {
      ...toDesktopBranchServerPageQuery(request),
      startDate: undefined,
      endDate: undefined,
    },
    requestBoundary.toISOString()
  );
}

function branchKeyRows(
  items: readonly { repoFullName: string | null; branchName: string }[]
): BranchKeyRow[] {
  return items.map((item) => ({
    repoFullName: item.repoFullName,
    branchName: item.branchName,
  }));
}
