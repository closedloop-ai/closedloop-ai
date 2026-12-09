import { BranchLifecycleState } from "@repo/app/branches/components/detail-design/branch-lifecycle-design-fixtures";
import { BranchLifecycleArtifactPanel } from "@repo/app/branches/components/detail-design/branch-lifecycle-design-preview";
import { TooltipProvider } from "@repo/design-system/components/ui/tooltip";

type LifecycleBrief = { name: string; line: string };

export const LIFECYCLE_BRIEFS: Readonly<
  Record<BranchLifecycleState, LifecycleBrief>
> = {
  [BranchLifecycleState.InProgress]: {
    name: "In progress",
    line: "A session is running on the branch; no before-and-after measure applies yet.",
  },
  [BranchLifecycleState.LikelyToLand]: {
    name: "In progress · likely to land",
    line: "No session is running, but the pull request is approved and its checks are green.",
  },
  [BranchLifecycleState.AtRiskOfGoingStale]: {
    name: "In progress · at risk of going stale",
    line: "Changes were requested and nobody has moved the branch for two and a half days; it goes stale at three.",
  },
  [BranchLifecycleState.SessionRunningQuiet]: {
    name: "In progress · session running, no activity",
    line: "A session is still running, but nothing has happened on the branch for four days and there is no pull request.",
  },
  [BranchLifecycleState.NotEnoughInfo]: {
    name: "In progress · not enough info",
    line: "The first session ended before any push: no pull request history and no activity reading, so no outcome is stated.",
  },
  [BranchLifecycleState.Stale]: {
    name: "Stale (needs recovery)",
    line: "No session is running and nothing merged; nobody has moved the branch for six days, past the three-day threshold.",
  },
  [BranchLifecycleState.Merged]: {
    name: "Merged",
    line: "The pull request merged; the page leads with the completed-work numbers.",
  },
  [BranchLifecycleState.PullRequestHistoryUnavailable]: {
    name: "In progress · pull request history unavailable",
    line: "As In progress, but the history read did not finish, so the page does not claim there is no pull request.",
  },
  [BranchLifecycleState.Draft]: {
    name: "In progress · draft pull request",
    line: "A session is still running and a draft pull request is open; cycle metrics do not apply yet.",
  },
  [BranchLifecycleState.MergedEvidenceUnavailable]: {
    name: "Merged · lead-time evidence missing",
    line: "Merged, but the lead-time evidence did not arrive; the outcome breakdown states the gap.",
  },
  [BranchLifecycleState.ClosedWithoutMerge]: {
    name: "Stale · closed without merge",
    line: "The pull request closed unmerged and nobody picked the branch up; Abandonment Duration replaces lead time.",
  },
  [BranchLifecycleState.MultiplePullRequests]: {
    name: "Merged · two pull requests",
    line: "#10141 closed, then #10168 merged; the selector re-scopes the pull request group only.",
  },
};

export function LifecycleStateBrief({
  state,
}: Readonly<{ state: BranchLifecycleState }>) {
  const brief = LIFECYCLE_BRIEFS[state];
  return (
    <p className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
      <span className="font-semibold text-base text-foreground">
        {brief.name}
      </span>
      <span className="text-muted-foreground text-sm">{brief.line}</span>
    </p>
  );
}

export function BranchLifecycleReviewPage({
  state,
}: Readonly<{ state: BranchLifecycleState }>) {
  return (
    <TooltipProvider>
      <div className="min-h-screen bg-muted/40 px-6 py-6">
        <div className="flex max-w-[1200px] flex-col gap-2">
          <div className="px-4">
            <LifecycleStateBrief state={state} />
          </div>
          <BranchLifecycleArtifactPanel key={state} state={state} />
        </div>
      </div>
    </TooltipProvider>
  );
}
