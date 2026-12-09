import { type BranchStatus, isBranchStatus } from "@repo/api/src/types/branch";
import type { Prisma } from "@repo/database";
import { resolveBranchLastActiveMetric } from "@repo/lib/branches/branch-last-active";
import type { SelectedBranchArtifact } from "../branch-read-selects";
import { selectedPullRequestRepositoryFullName } from "../selected-pull-request-repository-identity";
import { reportInvalidStoredListStatus } from "./stored-list-status-telemetry";

export const branchStoredListValuesSelect = {
  listStatus: true,
  listPullRequestDetailId: true,
  associatedPullRequestCount: true,
  listPullRequestObserved: true,
  locAdditions: true,
  locDeletions: true,
  locFilesChanged: true,
  locCacheAdditions: true,
  locCacheDeletions: true,
  sessionCount: true,
  lastActivityAt: true,
} satisfies Prisma.BranchDetailSelect;

export type BranchStoredListValues = Prisma.BranchDetailGetPayload<{
  select: typeof branchStoredListValuesSelect;
}>;

type BranchPullRequestRow =
  SelectedBranchArtifact["pullRequestDetails"][number];

export type BranchListRowValues = {
  status: BranchStatus;
  selectedPullRequest: BranchPullRequestRow | null;
  selectedPullRequestState: BranchPullRequestRow["prState"] | null;
  selectedItemId: string | null;
  associatedCount: number;
  additions: number | null;
  deletions: number | null;
  filesChanged: number | null;
  analyticsAdditions: number | null;
  analyticsDeletions: number | null;
  lastActiveAt: ReturnType<typeof resolveBranchLastActiveMetric>;
  qualifyingSessionCount?: number;
};

export function storedListRowValues(
  row: StoredListRow,
  items: readonly AssociatedItem[],
  liveStatus: () => BranchStatus
): BranchListRowValues {
  const stored = row.branch;
  const selectedPullRequest =
    row.pullRequestDetails.find(
      (detail) => detail.id === stored.listPullRequestDetailId
    ) ?? null;
  const selectedRepository = selectedPullRequest
    ? selectedPullRequestRepositoryFullName(row, selectedPullRequest)
    : null;
  return {
    status: listRowStatus(row, liveStatus),
    selectedPullRequest,
    selectedPullRequestState:
      selectedPullRequest && stored.listPullRequestObserved
        ? selectedPullRequest.prState
        : null,
    selectedItemId:
      items.find(
        (item) =>
          item.number === selectedPullRequest?.number &&
          item.repositoryFullName === selectedRepository
      )?.id ?? null,
    associatedCount: stored.associatedPullRequestCount,
    additions: stored.locAdditions,
    deletions: stored.locDeletions,
    filesChanged: stored.locFilesChanged,
    analyticsAdditions: stored.locCacheAdditions,
    analyticsDeletions: stored.locCacheDeletions,
    lastActiveAt: resolveBranchLastActiveMetric(
      stored.lastActivityAt
        ? [
            {
              sourceEventId: `branch:${row.id}`,
              occurredAt: stored.lastActivityAt.toISOString(),
            },
          ]
        : [],
      []
    ),
    qualifyingSessionCount: stored.sessionCount,
  };
}

type StoredListRow = Parameters<
  typeof selectedPullRequestRepositoryFullName
>[0] & {
  id: string;
  organizationId: string;
  pullRequestDetails: readonly BranchPullRequestRow[];
  branch: BranchStoredListValues;
};

type AssociatedItem = {
  id: string;
  number: number;
  repositoryFullName: string | null;
};

function listRowStatus(
  row: StoredListRow,
  liveStatus: () => BranchStatus
): BranchStatus {
  const { listStatus } = row.branch;
  if (listStatus === null || isBranchStatus(listStatus)) {
    return listStatus ?? liveStatus();
  }
  reportInvalidStoredListStatus(row.organizationId, row.id, listStatus);
  return liveStatus();
}
