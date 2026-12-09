const branchQueryRoot = ["branches"] as const;

export type BranchesQueryIdentity = {
  cacheScope?: string;
};

export const branchRowQueryKeys = {
  all: branchQueryRoot,
  details: [...branchQueryRoot, "detail"] as const,
  lists: [...branchQueryRoot, "list"] as const,
};

export const branchSelectedPullRequestQueryKeys = {
  all: [...branchQueryRoot, "selected-pull-request"] as const,
  files: (
    sourceScope: string,
    identity: BranchesQueryIdentity | undefined,
    branchId: string,
    repositoryFullName: string,
    pullRequestNumber: number
  ) =>
    [
      ...branchSelectedPullRequestQueryKeys.all,
      "files",
      sourceScope,
      branchQueryCacheScope(identity),
      branchId,
      repositoryFullName,
      pullRequestNumber,
    ] as const,
  diff: (
    sourceScope: string,
    identity: BranchesQueryIdentity | undefined,
    branchId: string,
    repositoryFullName: string,
    pullRequestNumber: number,
    path: string,
    baseSha: string,
    headSha: string
  ) =>
    [
      ...branchSelectedPullRequestQueryKeys.all,
      "diff",
      sourceScope,
      branchQueryCacheScope(identity),
      branchId,
      repositoryFullName,
      pullRequestNumber,
      path,
      baseSha,
      headSha,
    ] as const,
  checks: (
    sourceScope: string,
    identity: BranchesQueryIdentity | undefined,
    branchId: string,
    repositoryFullName: string,
    pullRequestNumber: number,
    headSha: string
  ) =>
    [
      ...branchSelectedPullRequestQueryKeys.all,
      "checks",
      sourceScope,
      branchQueryCacheScope(identity),
      branchId,
      repositoryFullName,
      pullRequestNumber,
      headSha,
    ] as const,
};

export function branchActivityQueryKey(
  sourceScope: string,
  identity: BranchesQueryIdentity | undefined,
  branchId: string
) {
  return [
    ...branchRowQueryKeys.details,
    sourceScope,
    branchQueryCacheScope(identity),
    branchId,
    "activity",
  ] as const;
}

export function branchQueryCacheScope(identity?: BranchesQueryIdentity) {
  return identity?.cacheScope ?? "default";
}
