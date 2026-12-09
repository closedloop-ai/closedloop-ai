import { GitHubPRState } from "@repo/api/src/types/github";

export const PullRequestLifecycle = {
  Open: "open",
  Draft: "draft",
  Merged: "merged",
  Closed: "closed",
} as const;

export type PullRequestLifecycle =
  (typeof PullRequestLifecycle)[keyof typeof PullRequestLifecycle];

export const PullRequestLifecycleLabels: Record<PullRequestLifecycle, string> =
  {
    [PullRequestLifecycle.Open]: "Open",
    [PullRequestLifecycle.Draft]: "Draft",
    [PullRequestLifecycle.Merged]: "Merged",
    [PullRequestLifecycle.Closed]: "Closed",
  };

type PullRequestLifecycleSource = {
  isDraft?: boolean | null;
  prState?: GitHubPRState | null;
  state?: GitHubPRState | null;
};

export function getPullRequestLifecycle(
  pullRequest: PullRequestLifecycleSource | null
): PullRequestLifecycle | null {
  const state = pullRequest?.state ?? pullRequest?.prState;
  switch (state) {
    case GitHubPRState.Merged:
      return PullRequestLifecycle.Merged;
    case GitHubPRState.Closed:
      return PullRequestLifecycle.Closed;
    case GitHubPRState.Open:
      return pullRequest?.isDraft
        ? PullRequestLifecycle.Draft
        : PullRequestLifecycle.Open;
    default:
      return null;
  }
}

export function pullRequestLifecycleLabel(
  pullRequest: PullRequestLifecycleSource | null
): string | null {
  const lifecycle = getPullRequestLifecycle(pullRequest);
  return lifecycle === null ? null : PullRequestLifecycleLabels[lifecycle];
}
