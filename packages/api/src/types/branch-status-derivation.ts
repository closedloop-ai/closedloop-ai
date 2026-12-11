import { BranchStatus } from "./branch.ts";
import { BranchMergedState } from "./branch-merged-state.ts";
import { GitHubPRState } from "./github-status.js";

export function toBranchStatus(
  artifactStatus: string | null,
  prState: GitHubPRState | null,
  isDraft: boolean,
  mergedState: BranchMergedState
): BranchStatus {
  if (mergedState === BranchMergedState.Merged) {
    return BranchStatus.Merged;
  }
  if (isDraft) {
    return BranchStatus.Draft;
  }
  if (
    artifactStatus === GitHubPRState.Closed ||
    prState === GitHubPRState.Closed
  ) {
    return BranchStatus.Closed;
  }
  if (prState === null) {
    return BranchStatus.Draft;
  }
  return BranchStatus.Open;
}
