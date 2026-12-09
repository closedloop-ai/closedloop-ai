import { normalizeRepoFullName } from "@repo/api/src/types/branch-repository";

export function selectedPullRequestRepositoryFullName(
  row: SelectedPullRequestRepositoryRow,
  detail: SelectedPullRequestRepositoryFields
): string | null {
  const fullName =
    detail.repository?.fullName ??
    detail.repositoryFullName ??
    row.branch?.repository?.fullName ??
    row.branch?.repositoryFullName;
  return fullName ? normalizeRepoFullName(fullName) : null;
}

type SelectedPullRequestRepositoryFields = {
  repositoryFullName?: string | null;
  repository?: { fullName: string } | null;
};

type SelectedPullRequestRepositoryRow = {
  branch: SelectedPullRequestRepositoryFields | null;
};
