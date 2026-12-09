import type { GitHubReadModelPullRequest } from "@repo/api/src/types/github-read-model";
export function collectHeadBranches(
  pullRequests: readonly GitHubReadModelPullRequest[]
): string[] {
  return [
    ...new Set(
      pullRequests
        .map((pullRequest) => pullRequest.headBranch)
        .filter((branchName) => branchName.length > 0)
    ),
  ];
}

export function parseNullableDate(value: string | null): Date | null {
  return value ? new Date(value) : null;
}
