import type { BranchRow, SelectedPullRequest } from "./mock";

export function buildSelectedPullRequest(
  row: BranchRow,
  selectedBody: string | null | undefined
): SelectedPullRequest | null {
  if (row.prNumber == null || selectedBody === undefined) {
    return null;
  }
  return {
    number: row.prNumber,
    title: row.prTitle,
    url: row.prUrl,
    state: row.prState,
    body: selectedBody,
  };
}
