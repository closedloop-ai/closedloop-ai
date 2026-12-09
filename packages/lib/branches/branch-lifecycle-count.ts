import { GitHubPRState } from "@repo/api/src/types/github-status";

export const PrLifecycle = {
  Active: "active",
  Merged: "merged",
  Closed: "closed",
} as const;
export type PrLifecycle = (typeof PrLifecycle)[keyof typeof PrLifecycle];

export function derivePrLifecycle(input: {
  prState: GitHubPRState | null;
  mergedAt: Date | string | null;
}): PrLifecycle | null {
  if (input.mergedAt != null) {
    return PrLifecycle.Merged;
  }
  if (input.prState === null) {
    return null;
  }
  switch (input.prState) {
    case GitHubPRState.Merged:
      return PrLifecycle.Merged;
    case GitHubPRState.Closed:
      return PrLifecycle.Closed;
    case GitHubPRState.Open:
      return PrLifecycle.Active;
    default:
      return assertUnreachablePrState(input.prState);
  }
}

export type PrLifecycleCounts = {
  active: number;
  merged: number;
  closed: number;
};

export function countPrLifecycle(
  branches: readonly {
    prState: GitHubPRState | null;
    mergedAt: Date | string | null;
  }[]
): PrLifecycleCounts {
  const counts: PrLifecycleCounts = { active: 0, merged: 0, closed: 0 };
  for (const branch of branches) {
    const lifecycle = derivePrLifecycle(branch);
    if (lifecycle !== null) {
      counts[lifecycle] += 1;
    }
  }
  return counts;
}

function assertUnreachablePrState(state: never): never {
  throw new Error(`Unhandled GitHubPRState: ${String(state)}`);
}
