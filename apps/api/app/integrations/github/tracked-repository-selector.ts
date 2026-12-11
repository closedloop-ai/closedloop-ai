import { normalizeRepoFullName } from "@repo/api/src/types/branch";

export function trackedRepositorySelector(input: {
  repositoryFullName: string;
  repositoryId: string | null;
}): TrackedRepositorySelector {
  if (input.repositoryId) {
    return { repositoryId: input.repositoryId };
  }
  return {
    repositoryId: null,
    repositoryFullName: normalizeRepoFullName(input.repositoryFullName),
  };
}

export type TrackedRepositorySelector =
  | { repositoryId: string }
  | { repositoryId: null; repositoryFullName: string };
