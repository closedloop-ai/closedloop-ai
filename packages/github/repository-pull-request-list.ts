import type { GitHubPullRequestSummary } from "@repo/api/src/types/github";
import type { GitHubReadModelPullRequest } from "@repo/api/src/types/github-read-model";
import { GitHubPRState } from "@repo/api/src/types/github-status";
import { gitHubConfirmedHeadBranch } from "@repo/api/src/types/pull-request-github-head";

export type RepositoryPullRequestListItem = GitHubPullRequestSummary;

type RepositoryPullRequestStateFilter = "open" | "closed" | "all";

export function normalizeRepositoryPullRequestListLimit(
  limit: number | undefined
): number {
  if (typeof limit !== "number" || !Number.isFinite(limit)) {
    return 30;
  }
  return Math.min(100, Math.max(1, Math.floor(limit)));
}

export function repositoryPullRequestMatchesState(
  pullRequest: GitHubReadModelPullRequest,
  state: RepositoryPullRequestStateFilter
): boolean {
  if (state === "all") {
    return true;
  }
  if (state === "open") {
    return pullRequest.state === GitHubPRState.Open;
  }
  return (
    pullRequest.state === GitHubPRState.Closed ||
    pullRequest.state === GitHubPRState.Merged
  );
}

export function mapRepositoryPullRequest(
  pullRequest: GitHubReadModelPullRequest,
  repositoryFullName: string
): RepositoryPullRequestListItem {
  const gitHubHeadBranch = gitHubConfirmedHeadBranch({
    headBranch: pullRequest.headBranch,
    headRepositoryFullName: pullRequest.headRepository?.repository.fullName,
    repositoryFullName,
  });
  return {
    githubId: pullRequest.githubId,
    number: pullRequest.number,
    title: pullRequest.title,
    htmlUrl: pullRequest.htmlUrl,
    headBranch: pullRequest.headBranch,
    baseBranch: pullRequest.baseBranch,
    headSha: pullRequest.headSha,
    state: pullRequest.state,
    isDraft: pullRequest.isDraft,
    additions: pullRequest.additions,
    deletions: pullRequest.deletions,
    changedFiles: pullRequest.changedFiles,
    closedAt: pullRequest.closedAt,
    mergedAt: pullRequest.mergedAt,
    mergeCommitSha: pullRequest.mergeCommitSha,
    updatedAt: pullRequest.updatedAt ?? "",
    author: pullRequest.author ?? "",
    checksStatus: pullRequest.checksStatus,
    reviewDecision: pullRequest.reviewDecision,
    ...(pullRequest.headRepository === undefined
      ? {}
      : { headRepository: pullRequest.headRepository }),
    ...(pullRequest.headRepositoryUnavailable === undefined
      ? {}
      : {
          headRepositoryUnavailable: pullRequest.headRepositoryUnavailable,
        }),
    ...(gitHubHeadBranch === undefined ? {} : { gitHubHeadBranch }),
  };
}
