// gardener-support: test and story data, not shipped
import { BranchLifecycleState } from "./branch-lifecycle-design-fixtures";

export const BRANCH_LIFECYCLE_AS_OF: Readonly<
  Record<BranchLifecycleState, string>
> = {
  [BranchLifecycleState.InProgress]: "2026-11-16T15:20:00.000Z",
  [BranchLifecycleState.Stale]: "2026-11-24T14:30:00.000Z",
  [BranchLifecycleState.Merged]: "2026-11-18T17:30:00.000Z",
  [BranchLifecycleState.LikelyToLand]: "2026-11-18T14:00:00.000Z",
  [BranchLifecycleState.AtRiskOfGoingStale]: "2026-11-20T22:30:00.000Z",
  [BranchLifecycleState.SessionRunningQuiet]: "2026-11-20T16:00:00.000Z",
  [BranchLifecycleState.NotEnoughInfo]: "2026-11-16T15:50:00.000Z",
  [BranchLifecycleState.PullRequestHistoryUnavailable]:
    "2026-11-16T15:20:00.000Z",
  [BranchLifecycleState.Draft]: "2026-11-17T10:50:00.000Z",
  [BranchLifecycleState.MergedEvidenceUnavailable]: "2026-11-18T17:30:00.000Z",
  [BranchLifecycleState.ClosedWithoutMerge]: "2026-11-24T14:30:00.000Z",
  [BranchLifecycleState.MultiplePullRequests]: "2026-11-18T17:30:00.000Z",
};
