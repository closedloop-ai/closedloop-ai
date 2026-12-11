import { BranchSyncStatus } from "@repo/api/src/types/artifact";
import { BranchStatus } from "@repo/api/src/types/branch";
import {
  BranchActivityAtomVersion,
  BranchActivityAttributionKind,
  BranchActivityEvidenceCompleteness,
  BranchActivitySource,
} from "@repo/api/src/types/branch-activity";
import { ChecksStatus } from "@repo/api/src/types/branch-checks";
import { GitHubPRState } from "@repo/api/src/types/github";
import {
  type SeededFileChange,
  toBranchFileChangeTotals,
} from "@/__tests__/support/branches/branch-file-change-totals.test-helpers";
import {
  observedPrStateForSelectedCloudPullRequest,
  projectCloudOwnedBranchAssociatedPullRequests,
  statusForSelectedCloudPullRequest,
} from "@/app/branches/branch-associated-pull-request-projection";
import { projectCloudCanonicalLastActive } from "@/app/branches/branch-canonical-metric-projection";
import { currentFileTotals, resolveDetailLoc } from "@/app/branches/branch-loc";
import type { projectCanonicalCloudBranchRow } from "@/app/branches/branch-read-service/canonical-projection";
import type { BranchDetailArtifactRow } from "@/app/branches/branch-read-service/persisted-row-read";
import type { BranchStoredListValues } from "@/app/branches/branch-read-service/stored-list-values";

export const ORGANIZATION_ID = "11111111-1111-4111-8111-111111111111";
export const NOW = new Date("2026-08-10T00:00:00.000Z");
export const REPO = "closedloop-ai/closedloop-ai";

export type BranchRowInput = Parameters<
  typeof projectCanonicalCloudBranchRow
>[0];

export function pullRequest(
  overrides: Partial<BranchRowInput["pullRequestDetails"][number]> = {}
): BranchRowInput["pullRequestDetails"][number] {
  return {
    id: "pr-1",
    authorLogin: null,
    branchArtifactId: "branch-1",
    repositoryId: "repo-1",
    repositoryFullName: REPO,
    repository: { fullName: REPO, githubRepoId: "gh-repo-1" },
    isCurrent: true,
    number: 1,
    title: "Pull request",
    htmlUrl: `https://github.com/${REPO}/pull/1`,
    prState: GitHubPRState.Open,
    isDraft: false,
    additions: 10,
    deletions: 2,
    changedFiles: 1,
    fetchMechanism: null,
    githubId: null,
    reviewDecision: null,
    githubCreatedAt: NOW,
    closedAt: null,
    mergedAt: null,
    lastVerifiedAt: NOW,
    lastRefreshAttemptAt: null,
    headRefOid: "a".repeat(40),
    headRefName: "feat/canonical",
    headRepositoryFullName: REPO,
    ...overrides,
  };
}

export function branchRow(
  overrides: Omit<Partial<BranchRowInput>, "branch"> & {
    branch?: Partial<BranchRowInput["branch"]>;
  }
): BranchRowInput {
  const { branch: branchOverrides, ...rowOverrides } = overrides;
  const row = {
    id: "branch-1",
    organizationId: ORGANIZATION_ID,
    name: "feat/canonical",
    status: BranchStatus.Open,
    priority: null,
    externalUrl: null,
    createdAt: NOW,
    projectId: null,
    project: null,
    assigneeId: null,
    assignee: null,
    tagArtifacts: [],
    pullRequestDetails: [pullRequest({ id: "live", number: 42 })],
    ...rowOverrides,
    _count: rowOverrides._count ?? {
      pullRequestDetails: rowOverrides.pullRequestDetails?.length ?? 1,
    },
  };
  const branch = {
    artifactId: "branch-1",
    repositoryId: "repo-1",
    repositoryFullName: REPO,
    branchName: "feat/canonical",
    baseBranch: "main",
    deletedAt: null,
    headSha: "head-sha-current",
    fileCacheHeadSha: "head-sha-current",
    fileCacheCapped: false,
    firstPushedAt: NOW,
    pushSource: "webhook",
    headShaSource: "push_webhook",
    headShaObservedAt: NOW,
    fileCacheStatus: "fresh",
    fileCacheFileCount: 1,
    activityAtoms: [
      {
        version: BranchActivityAtomVersion.V1,
        source: BranchActivitySource.GitHead,
        sourceEventId: "atom-1",
        occurredAt: NOW,
        activityKind: null,
        compatibilityAliasForSourceEventId: null,
        attributionKind: BranchActivityAttributionKind.Branch,
        pullRequestDetailId: null,
        completeness: BranchActivityEvidenceCompleteness.Complete,
        createdAt: NOW,
      },
    ],
    syncStatus: BranchSyncStatus.Idle,
    lastSyncStartedAt: NOW,
    lastSyncCompletedAt: NOW,
    lastSyncErrorCode: null,
    checksStatus: ChecksStatus.Passing,
    checksDetailTotalCount: 3,
    checksDetailHeadSha: null,
    repository: null,
    currentPullRequestDetail: null,
  };
  return {
    ...row,
    branch: {
      ...branch,
      ...storedListValuesFor({
        ...row,
        branch: { ...branch, fileChangeTotals: CACHE_FILE_CHANGE_TOTALS },
      }),
      ...branchOverrides,
    },
  };
}

export function storedListValuesFor(
  row: Pick<BranchDetailArtifactRow, "id" | "status" | "pullRequestDetails"> & {
    branch: Pick<
      BranchDetailArtifactRow["branch"],
      | "activityAtoms"
      | "fileChangeTotals"
      | "fileCacheHeadSha"
      | "headSha"
      | "fileCacheCapped"
      | "repositoryId"
      | "repositoryFullName"
      | "repository"
    > & { linkedSessionActivityAt?: Date | null };
  }
): BranchStoredListValues {
  const associated = projectCloudOwnedBranchAssociatedPullRequests(row);
  const selected = associated.selected ?? null;
  const fileTotals = currentFileTotals(
    row.branch.fileChangeTotals,
    row.branch.fileCacheHeadSha,
    row.branch.headSha,
    row.branch.fileCacheCapped
  );
  const loc = resolveDetailLoc(fileTotals, selected?.source ?? null);
  const lastActiveAt = projectCloudCanonicalLastActive(row).value;
  return {
    listStatus: statusForSelectedCloudPullRequest(row.status, selected),
    listPullRequestDetailId: selected?.source.id ?? null,
    associatedPullRequestCount: associated.collection.items.length,
    listPullRequestObserved:
      observedPrStateForSelectedCloudPullRequest(selected) !== null,
    locAdditions: loc.additions,
    locDeletions: loc.deletions,
    locFilesChanged: loc.filesChanged,
    locCacheAdditions: fileTotals.additions,
    locCacheDeletions: fileTotals.deletions,
    sessionCount: 0,
    lastActivityAt: lastActiveAt === null ? null : new Date(lastActiveAt),
  };
}

export function withStoredListValues<Row extends StoredListValuesSource>(
  row: Row,
  {
    fileChanges = [],
    storedListValues,
  }: {
    fileChanges?: readonly SeededFileChange[];
    storedListValues?: Partial<BranchStoredListValues>;
  }
): Row & { branch: Row["branch"] & BranchStoredListValues } {
  const fileChangeTotals = toBranchFileChangeTotals(
    fileChanges,
    row.branch.fileCacheHeadSha
  );
  const stored = storedListValuesFor({
    ...row,
    branch: { ...row.branch, fileChangeTotals },
  });
  return Object.assign(row, {
    branch: Object.assign(row.branch, stored, storedListValues),
  });
}

type StoredListValuesSource = Parameters<typeof storedListValuesFor>[0];

export const CACHE_FILE_CHANGE_TOTALS = toBranchFileChangeTotals(
  [{ additions: 30, deletions: 4 }],
  "head-sha-current"
);
