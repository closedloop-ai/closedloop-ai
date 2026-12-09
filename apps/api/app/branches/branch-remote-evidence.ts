import { branchCandidatePullRequests } from "./branch-canonical-pull-request";

type OwnedCurrentPullRequestDetail = {
  branchArtifactId: string;
  isCurrent: boolean;
  repositoryId: string | null;
};

type BranchWithCurrentPullRequest<
  Detail extends OwnedCurrentPullRequestDetail,
> = {
  id: string;
  branch: {
    currentPullRequestDetail: Detail | null;
    repositoryId: string | null;
  } | null;
  pullRequestDetails: readonly Detail[];
};

export function getOwnedCurrentPullRequestDetail<
  Detail extends OwnedCurrentPullRequestDetail,
>(row: BranchWithCurrentPullRequest<Detail>): Detail | null {
  if (!row.branch) {
    return null;
  }
  return (
    branchCandidatePullRequests(row.branch, row.pullRequestDetails).find(
      (detail) =>
        detail.isCurrent &&
        detail.branchArtifactId === row.id &&
        detail.repositoryId === row.branch?.repositoryId
    ) ?? null
  );
}
