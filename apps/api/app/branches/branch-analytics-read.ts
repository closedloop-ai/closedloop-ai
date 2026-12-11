import "server-only";

import type { BranchAnalytics } from "@repo/api/src/types/branch";
import { BranchListPageMode } from "@repo/api/src/types/branch-list-contract";
import {
  setAppSpanAttributes,
  withAppSpan,
} from "@repo/observability/tracing/spans";
import {
  RequestPhase,
  timeRequestPhase,
} from "@/lib/observability/request-span-attribution";
import type { OrgMergedPullRequestAdmissionMap } from "@/lib/pull-request-population";
import { branchAnalyticsCohortWindow } from "./branch-analytics-cohort-window";
import {
  buildBranchAnalytics,
  withCanonicalSpendKpis,
} from "./branch-analytics-kpis";
import { readBranchAttributedSessionCost } from "./branch-attributed-session-cost";
import {
  type CloudCanonicalMetricCohortRow,
  type CloudCorpusObservations,
  projectCloudCanonicalMetrics,
} from "./branch-canonical-metric-projection";
import { readBranchListFailingOpen } from "./branch-list-enrichment";
import type { BranchListQuery } from "./branch-list-query";
import { startMetricFactsOnCohort } from "./branch-metric-facts-start";
import type { BranchPenseroNumerator } from "./branch-pensero-numerator";
import { BranchProductReadWorkload } from "./branch-product-read-snapshot";
import { withBranchPushLocEvidence } from "./branch-push-loc-read";
import { toBranchAnalyticsMetrics } from "./branch-read-service/analytics-metrics";
import {
  loadBranchAnalyticsRowCohorts,
  nonDateCandidatePopulationSql,
} from "./branch-read-service/analytics-row-cohorts";
import { loadCanonicalMetricProjectionInputs } from "./branch-read-service/canonical-metric-populations";

export async function readBranchAnalytics(
  organizationId: string,
  query: BranchListQuery,

  readCohortPenseroPoints?: CohortPenseroPointsReader
): Promise<BranchAnalytics> {
  const metricFacts = startMetricFactsOnCohort(organizationId, query);
  const {
    analytics,
    projection,
  }: {
    analytics: BranchAnalytics;
    projection: CanonicalMetricProjectionCarrier;
  } = await timeRequestPhase(RequestPhase.Snapshot, () =>
    readBranchListFailingOpen(
      organizationId,
      (db, enrichment) => {
        return withAppSpan(
          "branches.analytics.total",
          async () => {
            const now = new Date();
            // ISS-13945: the facts start on S1's candidate ids, before
            // hydration; `settle` reads again if hydration drops one.
            const { rows, canonicalRows, populationObserved } =
              await loadBranchAnalyticsRowCohorts(
                db,
                organizationId,
                query,
                now.toISOString(),
                (candidateIds) => metricFacts.provide(candidateIds, now)
              );
            setAppSpanAttributes({
              "branches.analytics.initial.row_count": rows.length,
            });
            setAppSpanAttributes({
              "branches.analytics.canonical.row_count": canonicalRows.length,
            });
            const { orgMergedPullRequestAdmissionByBranchId, pushLocEvidence } =
              await loadCanonicalMetricProjectionInputs(
                db,
                organizationId,
                canonicalRows,
                canonicalRows.map((row) => row.id),
                enrichment,
                branchAnalyticsCohortWindow(query, now) === null
                  ? undefined
                  : nonDateCandidatePopulationSql(organizationId, query, now)
              );
            const observed: CloudCorpusObservations = {
              ...(pushLocEvidence.pushCaptureObserved === undefined
                ? {}
                : { pushCaptureObserved: pushLocEvidence.pushCaptureObserved }),
              ...(populationObserved === undefined
                ? {}
                : { populationObserved }),
            };
            setAppSpanAttributes({
              ...(observed.pushCaptureObserved === undefined
                ? {}
                : {
                    "branches.analytics.push_capture_observed":
                      observed.pushCaptureObserved,
                  }),
              ...(observed.populationObserved === undefined
                ? {}
                : {
                    "branches.analytics.population_observed":
                      observed.populationObserved,
                  }),
            });
            const metrics = rows.map(toBranchAnalyticsMetrics);
            const analytics = withAppSpan("branches.analytics.kpi_fold", () =>
              buildBranchAnalytics({ metrics })
            );

            return {
              analytics,
              projection: {
                rows: withBranchPushLocEvidence(canonicalRows, pushLocEvidence),
                branchArtifactIds: canonicalRows.map((row) => row.id),
                listRowBranchIds: rows.map((row) => row.id),
                now,
                orgMergedPullRequestAdmissionByBranchId,
                observed,
              },
            };
          },
          branchAnalyticsTotalSpanAttributes(query)
        );
      },
      BranchProductReadWorkload.FullCorpus
    )
  );
  const penseroPoints = await resolveCohortPenseroPoints(
    readCohortPenseroPoints,
    projection.branchArtifactIds ?? []
  );
  const [[pullRequestFacts, costFacts], attributedSessionCost] =
    await Promise.all([
      timeRequestPhase(RequestPhase.MetricFacts, () =>
        metricFacts.settle(projection.branchArtifactIds ?? [], projection.now)
      ),
      // ISS-14615: the list cohort's stored allocation shares, read after the
      // snapshot closes on the ids the snapshot matched.
      timeRequestPhase(RequestPhase.AttributedSessionCost, () =>
        readBranchAttributedSessionCost(
          organizationId,
          projection.listRowBranchIds,
          query
        )
      ),
    ]);
  return timeRequestPhase(RequestPhase.Projection, () => {
    const canonicalMetrics = withAppSpan(
      "branches.analytics.canonical_metrics_projection",
      () =>
        projectCloudCanonicalMetrics(
          projection.rows,
          query,
          projection.now,
          projection.orgMergedPullRequestAdmissionByBranchId,
          penseroPoints,
          pullRequestFacts,
          costFacts,
          projection.observed
        )
    );
    return Promise.resolve({
      ...withCanonicalSpendKpis(analytics, canonicalMetrics),
      canonicalMetrics,
      ...(attributedSessionCost ? { attributedSessionCost } : {}),
    });
  });
}

type CanonicalMetricProjectionCarrier = {
  rows: readonly CloudCanonicalMetricCohortRow[];

  branchArtifactIds?: readonly string[];
  listRowBranchIds: readonly string[];

  now: Date;
  orgMergedPullRequestAdmissionByBranchId: OrgMergedPullRequestAdmissionMap;
  observed: CloudCorpusObservations;
};

export type CohortPenseroPointsReader = (
  branchArtifactIds: readonly string[]
) => Promise<BranchPenseroNumerator | null>;

function resolveCohortPenseroPoints(
  read: CohortPenseroPointsReader | undefined,
  branchArtifactIds: readonly string[]
): Promise<BranchPenseroNumerator | null> {
  return read
    ? timeRequestPhase(RequestPhase.Pensero, () => read(branchArtifactIds))
    : Promise.resolve(null);
}

function branchAnalyticsTotalSpanAttributes(query: BranchListQuery) {
  return {
    "branches.analytics.page_mode_server":
      query.pageMode === BranchListPageMode.Server,
    "branches.analytics.date_bounded": Boolean(
      query.startDate || query.endDate
    ),
    "branches.analytics.has_status_filter": Boolean(query.status),
    "branches.analytics.has_search_filter": Boolean(query.search),
    "branches.analytics.has_repository_filter": Boolean(query.repository),
    "branches.analytics.limit": query.limit,
    "branches.analytics.offset": query.offset,
  };
}
