import type { BranchPageDetail } from "@repo/api/src/types/branch";
import {
  associatedPullRequestsWithholdDecisions,
  BranchAssociatedPullRequestProvenance,
  metricAssociatedPullRequestCollection,
} from "@repo/api/src/types/branch-associated-pull-request";
import { resolveAttributedBranchCost } from "@repo/api/src/types/branch-cost";
import type { BranchListMetricBundle } from "@repo/api/src/types/branch-metrics";
import type { BranchPhaseAttributionResult } from "@repo/api/src/types/branch-phase-attribution";
import type { BranchMetricCostFacts } from "@repo/lib/branches/branch-cost-facts";
import {
  branchMetricCycleFromPullRequest,
  calculateBranchDetailMetrics,
  selectedCycleSuccessfulPushAt,
} from "@repo/lib/branches/branch-detail-outcomes";
import type { BranchPenseroPointsInput } from "@repo/lib/branches/branch-detail-pensero-points";
import { resolveBranchLastActiveMetric } from "@repo/lib/branches/branch-last-active";
import {
  type CanonicalBranchListMetricProjectionInput,
  projectCanonicalBranchListMetrics,
} from "@repo/lib/branches/branch-list-metric-projection";
import type { BranchMetricPullRequestFacts } from "@repo/lib/branches/branch-pull-request-metrics";
import { setAppSpanAttributes } from "@repo/observability/tracing/spans";
import type { OrgMergedPullRequestAdmissionMap } from "@/lib/pull-request-population";
import {
  type CanonicalCloudBranchActivityAtom,
  latestEligibleCloudBranchActivityAtom,
} from "./branch-activity-canonical-read";
import {
  type CloudBranchProjectionInput,
  type CloudPullRequestProjectionInput,
  cloudAssociatedPullRequestCandidates,
  projectCloudOwnedBranchAssociatedPullRequests,
  statusForSelectedCloudPullRequest,
} from "./branch-associated-pull-request-projection";
import type { BranchPenseroNumerator } from "./branch-pensero-numerator";
import { cloudPublicationLocEvidence } from "./branch-publication-loc-projection";
import type {
  BranchPushLocAtom,
  UnusableBranchPushLocAtom,
} from "./branch-push-loc-read";
import type { BranchFileChangeTotals } from "./branch-read-service/file-change-totals-read";
import type { SessionUsage } from "./branch-read-service/session-usage-window";

type CloudMetricPullRequest = CloudPullRequestProjectionInput & {
  id: string;
  githubId: string | null;
  additions: number | null;
  deletions: number | null;
  headRefOid: string | null;
  headRefName: string | null;
  headRepositoryFullName: string | null;
};

export type CloudCanonicalMetricRow =
  CloudBranchProjectionInput<CloudMetricPullRequest> & {
    status: string;
    _count: { pullRequestDetails: number };
    branch: NonNullable<
      CloudBranchProjectionInput<CloudMetricPullRequest>["branch"]
    > & {
      activityAtoms: readonly CanonicalCloudBranchActivityAtom[];
      pushLocAtoms?: readonly BranchPushLocAtom[];
      unusablePushLocAtoms?: readonly UnusableBranchPushLocAtom[];
      pushLocEvidenceTruncated?: boolean;
      branchName: string;
      deletedAt?: Date | null;
      firstPushedAt: Date | null;
      pushSource: string | null;
      headSha: string | null;
      headShaSource: string | null;
      headShaObservedAt: Date | null;
      fileCacheStatus: string;
      fileCacheHeadSha: string | null;
      fileCacheCapped: boolean;
      fileCacheFileCount: number;
      fileChangeTotals: BranchFileChangeTotals;
    };
  };

export function projectCloudCanonicalLastActive(
  row: CloudCanonicalActivityRow
) {
  const event = canonicalCloudAtomEvent(row);
  const linkedSessionActivityAt = row.branch.linkedSessionActivityAt ?? null;
  return resolveBranchLastActiveMetric(
    event ? [event] : [],
    linkedSessionActivityAt === null
      ? []
      : [
          {
            sessionId: `branch:${row.id}:linked-sessions`,
            lastActivityAt: linkedSessionActivityAt,
          },
        ]
  );
}

export type CloudCorpusObservations = Pick<
  CanonicalBranchListMetricProjectionInput,
  "pushCaptureObserved" | "populationObserved"
>;

export type CloudCanonicalMetricCohortRow = CloudCanonicalMetricRow & {
  branch: { lastActivityAt: Date | null };
};

export function projectCloudCanonicalMetrics(
  rows: readonly CloudCanonicalMetricCohortRow[],
  query: { startDate?: Date; endDate?: Date },
  requestBoundary: Date,
  orgMergedPullRequestAdmissionByBranchId: OrgMergedPullRequestAdmissionMap,
  penseroPoints?: BranchPenseroPointsInput | null,
  pullRequestFacts?: BranchMetricPullRequestFacts,
  costFacts?: BranchMetricCostFacts,
  observed: CloudCorpusObservations = {}
): BranchListMetricBundle {
  setAppSpanAttributes({
    "branches.analytics.canonical_metrics_projection.row_count": rows.length,
    "branches.analytics.canonical_metrics_projection.date_bounded": Boolean(
      query.startDate || query.endDate
    ),
  });
  const projections = rows.map((row) => ({
    row,
    associated: projectCloudOwnedBranchAssociatedPullRequests(row),
    activity: canonicalCloudActivityEvent(row),
  }));
  const locEvidence = cloudPublicationLocEvidence(
    rows,
    orgMergedPullRequestAdmissionByBranchId
  );
  setAppSpanAttributes({
    "branches.analytics.canonical_metrics_projection.loc_complete_branch_count":
      locEvidence.completeBranchIds.length,
  });
  return projectCanonicalBranchListMetrics({
    branches: projections.map(({ row, associated, activity }) => ({
      id: row.id,
      status: statusForSelectedCloudPullRequest(
        row.status,
        associated.selected ?? null
      ),
      ...(row.branch.deletedAt === undefined
        ? {}
        : { deleted: row.branch.deletedAt !== null }),
      lastActivityAt: activity?.occurredAt ?? null,
    })),
    ...(pullRequestFacts ? { pullRequestFacts } : {}),
    pullRequestCoverageGaps: rows.flatMap((row) =>
      associatedPullRequestsWithholdDecisions(
        metricAssociatedPullRequestCollection(
          cloudAssociatedPullRequestCandidates(row),
          BranchAssociatedPullRequestProvenance.PersistedCloud
        )
      )
        ? [{ branchId: row.id, occurredAt: null }]
        : []
    ),
    ...(costFacts ? { costFacts } : {}),
    lastActiveEvents: projections.flatMap(({ activity }) =>
      activity ? [activity] : []
    ),
    lastActiveCoverageComplete: false,
    locContributions: locEvidence.contributions,
    locCoverageGaps: locEvidence.coverageGaps,
    locCompleteBranchIds: locEvidence.completeBranchIds,
    ...observed,
    ...(observed.pushCaptureObserved === undefined
      ? {}
      : { capturedPushContributions: locEvidence.capturedPushContributions }),
    ...(penseroPoints ? { penseroPoints } : {}),
    locCoverageComplete: locEvidence.coverageComplete,
    startDate: query.startDate,
    endDate: query.endDate,
    now: requestBoundary,
  });
}

type CloudCanonicalActivityRow = {
  id: string;
  pullRequestDetails: readonly { id: string; branchArtifactId: string }[];
  branch: {
    activityAtoms: readonly CanonicalCloudBranchActivityAtom[];
    linkedSessionActivityAt?: Date | null;
  };
};

function canonicalCloudActivityEvent(row: CloudCanonicalMetricCohortRow):
  | {
      sourceEventId: string;
      occurredAt: string;
    }
  | undefined {
  const occurredAt = row.branch.lastActivityAt;
  if (!occurredAt) {
    return;
  }
  return {
    sourceEventId: `branch:${row.id}`,
    occurredAt: occurredAt.toISOString(),
  };
}

function canonicalCloudAtomEvent(row: CloudCanonicalActivityRow):
  | {
      sourceEventId: string;
      occurredAt: string;
    }
  | undefined {
  const atom = latestEligibleCloudBranchActivityAtom(row);
  if (!atom) {
    return;
  }
  return {
    sourceEventId: `branch:${row.id}:${atom.source}:${atom.sourceEventId}`,
    occurredAt: atom.occurredAt.toISOString(),
  };
}

export function attachCanonicalDetailMetrics(
  detail: Pick<
    BranchPageDetail,
    | "associatedPullRequests"
    | "canonicalMetrics"
    | "canonicalMetricCycle"
    | "estimatedCostUsd"
    | "attributedCostUsd"
  >,
  phaseAttribution: BranchPhaseAttributionResult,
  selectedPullRequestLoc: {
    additions: number | null;
    deletions: number | null;
  } | null,
  selectedCycleSuccessfulPushAt: string | null = null,
  lifetimeLocEvidence?: ReturnType<typeof cloudPublicationLocEvidence>,
  qualifyingSessionCount?: number,
  penseroPoints?: BranchPenseroNumerator | null
): void {
  const metricPullRequests = detail.associatedPullRequests;
  const selectedMetricPullRequest = metricPullRequests?.items.find(
    (pullRequest) => pullRequest.id === metricPullRequests.selectedId
  );
  detail.canonicalMetricCycle = branchMetricCycleFromPullRequest(
    selectedMetricPullRequest ?? null,
    selectedCycleSuccessfulPushAt
  );
  detail.canonicalMetrics = calculateBranchDetailMetrics({
    attributedCostUsd: resolveAttributedBranchCost(detail),
    selectedPrAdditions: selectedPullRequestLoc?.additions ?? null,
    selectedPrDeletions: selectedPullRequestLoc?.deletions ?? null,
    selectedPrLocComplete:
      selectedPullRequestLoc?.additions !== null &&
      selectedPullRequestLoc?.additions !== undefined &&
      selectedPullRequestLoc.deletions !== null,
    ...(lifetimeLocEvidence
      ? {
          lifetimeLocContributions: lifetimeLocEvidence.contributions,
          lifetimeLocCoverageComplete: lifetimeLocEvidence.coverageComplete,
        }
      : {}),
    ...(qualifyingSessionCount === undefined ? {} : { qualifyingSessionCount }),
    ...(penseroPoints ? { penseroPoints } : {}),
    phaseAttribution,
    selectedCycle: detail.canonicalMetricCycle,
  });
}

export function selectedCyclePushAt(
  detail: Pick<BranchPageDetail, "associatedPullRequests">,
  usage: SessionUsage,
  firstPushedAt: Date | null
): string | null {
  const lifecycleEvents = usage.lifecycleEventsBySession
    ? [...usage.lifecycleEventsBySession.values()].flat()
    : [];
  return selectedCycleSuccessfulPushAt(
    detail.associatedPullRequests,
    lifecycleEvents,
    firstPushedAt?.toISOString() ?? null
  );
}
