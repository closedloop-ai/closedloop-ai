import { normalizeRepoFullName } from "./branch-repository.ts";

export function gitHubConfirmedHeadBranch(input: {
  headBranch: string | null | undefined;
  headRepositoryFullName: string | null | undefined;
  repositoryFullName: string | null | undefined;
}): string | undefined {
  if (
    !(
      input.headBranch &&
      input.headRepositoryFullName &&
      input.repositoryFullName
    )
  ) {
    return;
  }
  return normalizeRepoFullName(input.headRepositoryFullName) ===
    normalizeRepoFullName(input.repositoryFullName)
    ? input.headBranch
    : undefined;
}
