import { branchListCohortKey } from "@repo/api/src/types/branch-list-cohort";
import { GitHubPRState } from "@repo/api/src/types/github";
import type { Prisma } from "@repo/database";
import { setAppSpanAttributes } from "@repo/observability/tracing/spans";
import {
  type OrgMergedPullRequestAdmissionMap,
  readOrgMergedPullRequestAdmissionByBranchId,
} from "@/lib/pull-request-population";
import { getGlobalBranchMetricDivisorCandidates } from "../branch-candidate-read";
import type { CloudCanonicalMetricRow } from "../branch-canonical-metric-projection";
import type { BranchListEnrichmentDomain } from "../branch-list-enrichment";
import type { BranchListQuery } from "../branch-list-query";
import {
  type BranchPushLocEvidence,
  loadBranchPushLocAtomsInSnapshot,
} from "../branch-push-loc-read";
import type { getBranchLifetimeUsage } from "./session-usage-window";

type CanonicalMetricClient = Parameters<typeof getBranchLifetimeUsage>[0] &
  Parameters<typeof getGlobalBranchMetricDivisorCandidates>[0] &
  Parameters<typeof readOrgMergedPullRequestAdmissionByBranchId>[0];

export type GlobalDivisorCandidateMemo = Map<string, Promise<string[]>>;

export function createGlobalDivisorCandidateMemo(): GlobalDivisorCandidateMemo {
  return new Map();
}

export function loadOrgMergedPullRequestAdmissionForRows(
  db: Parameters<typeof readOrgMergedPullRequestAdmissionByBranchId>[0],
  organizationId: string,
  rows: readonly CloudCanonicalMetricRow[]
): Promise<OrgMergedPullRequestAdmissionMap> {
  return readOrgMergedPullRequestAdmissionByBranchId(
    db,
    organizationId,
    rows.flatMap((row) =>
      hasOrgPullRequestMetricCandidate(row)
        ? [
            {
              branchArtifact: {
                id: row.id,
                _count: row._count,
              },
            },
          ]
        : []
    )
  );
}

function hasOrgPullRequestMetricCandidate(
  row: CloudCanonicalMetricRow
): boolean {
  return row.pullRequestDetails.some(
    (pullRequest) =>
      pullRequest.lastVerifiedAt !== null &&
      (pullRequest.prState === GitHubPRState.Merged ||
        pullRequest.prState === GitHubPRState.Closed)
  );
}

export function loadGlobalDivisorCandidates(
  db: CanonicalMetricClient,
  organizationId: string,
  globalQuery: BranchListQuery,
  memo?: GlobalDivisorCandidateMemo
): Promise<string[]> {
  const key = globalDivisorCandidateCacheKey(organizationId, globalQuery);
  const cached = memo?.get(key);
  if (cached) {
    return cached;
  }
  const candidates = getGlobalBranchMetricDivisorCandidates(
    db,
    organizationId,
    globalQuery
  );
  memo?.set(key, candidates);
  return candidates;
}

export async function loadCanonicalMetricProjectionInputs(
  db: CanonicalMetricClient &
    Parameters<typeof loadBranchPushLocAtomsInSnapshot>[0],
  organizationId: string,
  rows: readonly CloudCanonicalMetricRow[],
  branchIds: readonly string[],
  enrichment: BranchListEnrichmentDomain,
  pushCapturePopulation: Prisma.Sql | undefined
): Promise<{
  orgMergedPullRequestAdmissionByBranchId: OrgMergedPullRequestAdmissionMap;
  pushLocEvidence: BranchPushLocEvidence;
}> {
  const [orgMergedPullRequestAdmissionByBranchId, pushLocEvidence] =
    await Promise.all([
      loadOrgMergedPullRequestAdmissionForRows(db, organizationId, rows),
      loadBranchPushLocAtomsInSnapshot(
        db,
        organizationId,
        branchIds,
        enrichment,
        pushCapturePopulation
      ),
    ]);
  setAppSpanAttributes({
    "branches.analytics.push_loc.branch_count": pushLocEvidence.byBranchId.size,
    "branches.analytics.push_loc.truncated_branch_count":
      pushLocEvidence.truncatedBranchIds.size,
    "branches.analytics.push_loc.unusable_branch_count":
      pushLocEvidence.unusableByBranchId.size,
  });
  return { orgMergedPullRequestAdmissionByBranchId, pushLocEvidence };
}

function globalDivisorCandidateCacheKey(
  organizationId: string,
  globalQuery: BranchListQuery
): string {
  return `${organizationId}:${branchListCohortKey({
    ...globalQuery,
    startDate: undefined,
    endDate: undefined,
  })}`;
}
