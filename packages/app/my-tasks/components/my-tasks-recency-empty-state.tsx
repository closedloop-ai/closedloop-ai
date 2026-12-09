"use client";

import {
  MY_TASKS_RECENCY_EMPTY_BODY,
  MY_TASKS_RECENCY_EMPTY_TITLE,
  MY_TASKS_RECENCY_SHOW_ALL_LABEL,
} from "@repo/app/my-tasks/lib/my-tasks-recency-window";
import { Button } from "@repo/design-system/components/ui/button";
import { EmptyState } from "@repo/design-system/components/ui/empty-state";
import { ClockIcon } from "lucide-react";

type MyTasksRecencyEmptyStateProps = {
  readonly onShowAll: () => void;
};

export function MyTasksRecencyEmptyState({
  onShowAll,
}: MyTasksRecencyEmptyStateProps) {
  return (
    <EmptyState
      action={
        <Button onClick={onShowAll} variant="outline">
          {MY_TASKS_RECENCY_SHOW_ALL_LABEL}
        </Button>
      }
      description={MY_TASKS_RECENCY_EMPTY_BODY}
      icon={ClockIcon}
      title={MY_TASKS_RECENCY_EMPTY_TITLE}
    />
  );
}
