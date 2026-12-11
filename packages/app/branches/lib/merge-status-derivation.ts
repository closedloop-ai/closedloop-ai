import type { BranchPrState, BranchStatus } from "@repo/api/src/types/branch";
import { BranchStatus as BranchStatusEnum } from "@repo/api/src/types/branch";
import { GitHubPRState } from "@repo/api/src/types/github";

export const LifecycleTone = {
  Open: "open",
  Review: "review",
  Merged: "merged",
  Draft: "draft",
  Blocked: "blocked",
  Closed: "closed",
  Gated: "gated",
} as const;
export type LifecycleTone = (typeof LifecycleTone)[keyof typeof LifecycleTone];

export type LifecycleBadge = { label: string; tone: LifecycleTone };

const STATUS_BADGE: Record<BranchStatus, LifecycleBadge> = {
  [BranchStatusEnum.Open]: { label: "Open", tone: LifecycleTone.Open },
  [BranchStatusEnum.Review]: { label: "In review", tone: LifecycleTone.Review },
  [BranchStatusEnum.Merged]: { label: "Merged", tone: LifecycleTone.Merged },
  [BranchStatusEnum.Draft]: { label: "Draft", tone: LifecycleTone.Draft },
  [BranchStatusEnum.Blocked]: { label: "Blocked", tone: LifecycleTone.Blocked },
  [BranchStatusEnum.Closed]: { label: "Closed", tone: LifecycleTone.Closed },
};

function persistedBadge(persisted: {
  prState: BranchPrState | null;
  status: BranchStatus | null;
}): LifecycleBadge {
  if (persisted.status) {
    return STATUS_BADGE[persisted.status];
  }
  if (persisted.prState === GitHubPRState.Merged) {
    return { label: "Merged", tone: LifecycleTone.Merged };
  }
  if (persisted.prState === GitHubPRState.Closed) {
    return { label: "Closed", tone: LifecycleTone.Closed };
  }
  if (persisted.prState === GitHubPRState.Open) {
    return { label: "Open", tone: LifecycleTone.Open };
  }
  return { label: "Status unavailable", tone: LifecycleTone.Gated };
}

export function deriveLifecycleBadge(input: {
  persisted: { prState: BranchPrState | null; status: BranchStatus | null };
}): LifecycleBadge {
  return persistedBadge(input.persisted);
}
