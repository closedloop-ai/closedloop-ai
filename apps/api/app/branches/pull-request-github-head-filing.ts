import { normalizeRepoFullName } from "@repo/api/src/types/branch";
import type { GitHubReadModelPullRequest } from "@repo/api/src/types/github-read-model";
import { gitHubConfirmedHeadBranch } from "@repo/api/src/types/pull-request-github-head";

export type PullRequestGitHubHead = {
  branchName: string;
  repositoryFullName: string | null | undefined;
  updatedAt: Date | null;
};

export type GitHubPullRequestHeadRead = Pick<
  GitHubReadModelPullRequest,
  "headBranch" | "headRepository"
> & { updatedAt?: string | null };

export type PullRequestFiling = {
  repositoryFullName: string | null;
  branch: { branchName: string; repositoryFullName: string } | null;
};

export function pullRequestGitHubHead(
  read: GitHubPullRequestHeadRead
): PullRequestGitHubHead {
  const updatedAt = read.updatedAt ? new Date(read.updatedAt) : null;
  return {
    branchName: read.headBranch,
    repositoryFullName: read.headRepository?.repository.fullName,
    updatedAt:
      updatedAt && !Number.isNaN(updatedAt.getTime()) ? updatedAt : null,
  };
}

export function needsGitHubHeadRefile(
  filing: PullRequestFiling,
  head: PullRequestGitHubHead
): boolean {
  const confirmed = gitHubConfirmedHeadBranch({
    headBranch: head.branchName,
    headRepositoryFullName: head.repositoryFullName,
    repositoryFullName: filing.repositoryFullName,
  });
  if (!(confirmed && filing.repositoryFullName && filing.branch)) {
    return false;
  }
  return (
    filing.branch.branchName !== confirmed ||
    normalizeRepoFullName(filing.branch.repositoryFullName) !==
      normalizeRepoFullName(filing.repositoryFullName)
  );
}
