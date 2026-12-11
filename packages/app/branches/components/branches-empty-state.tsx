"use client";

import { MY_TASKS_RECENCY_SHOW_ALL_LABEL } from "@repo/app/my-tasks/lib/my-tasks-recency-window";
import { ListReadErrorAlert } from "@repo/app/shared/components/list-read-error-alert";
import { Button } from "@repo/design-system/components/ui/button";
import { EmptyState } from "@repo/design-system/components/ui/empty-state";
import { GitBranchIcon } from "lucide-react";

export const BranchesEmptyVariant = {
  NoBranches: "no-branches",
  NoMatches: "no-matches",
  Unavailable: "unavailable",
} as const;
export type BranchesEmptyVariant =
  (typeof BranchesEmptyVariant)[keyof typeof BranchesEmptyVariant];

export type BranchesEmptyStateProps = {
  variant: BranchesEmptyVariant;
  onShowAllTime?: () => void;
  onRetry?: () => void;
};

export function BranchesEmptyState({
  variant,
  onShowAllTime,
  onRetry,
}: Readonly<BranchesEmptyStateProps>) {
  if (variant === BranchesEmptyVariant.Unavailable) {
    return (
      <ListReadErrorAlert
        action={
          onRetry ? (
            <Button onClick={onRetry} type="button" variant="outline">
              {BRANCHES_RETRY_LABEL}
            </Button>
          ) : null
        }
        description="Something went wrong loading your branches."
        title="Couldn't load branches"
      />
    );
  }

  if (variant === BranchesEmptyVariant.NoMatches) {
    return (
      <EmptyState
        action={
          onShowAllTime ? (
            <Button onClick={onShowAllTime} type="button" variant="outline">
              {MY_TASKS_RECENCY_SHOW_ALL_LABEL}
            </Button>
          ) : undefined
        }
        description={
          onShowAllTime
            ? "No branches were active in the selected date range."
            : "No branches match the current filters. Try clearing a filter."
        }
        icon={GitBranchIcon}
        size="compact"
        title="No matching branches"
      />
    );
  }

  return (
    <EmptyState
      description="Branches appear here once they're synced from your connected provider."
      icon={GitBranchIcon}
      size="compact"
      title="No branches yet"
    />
  );
}

export const BRANCHES_RETRY_LABEL = "Retry";
