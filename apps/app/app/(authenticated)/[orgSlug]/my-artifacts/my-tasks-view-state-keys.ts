"use client";

import { useViewStateKey } from "@repo/app/shared/hooks/use-view-state-key";

const MY_TASKS_COLUMN_VISIBILITY_KEY = "table:columns:my-tasks";
const MY_TASKS_COLUMN_ORDER_KEY = "table:column-order:my-tasks";
const MY_TASKS_SCROLL_KEY = "table:scroll:my-tasks";
const MY_TASKS_EXPANSION_KEY = "my-tasks-artifacts";

export const MY_TASKS_SORT_KEY = "table:sort:my-tasks";
export const MY_TASKS_FILTERS_KEY = "table:filters:my-tasks";
export const MY_TASKS_GROUP_BY_KEY = "table:groupByStatus:my-tasks";

export type MyTasksViewStateKeys = {
  columnVisibility: string | null;
  columnOrder: string | null;
  scroll: string | null;
  expansion: string | null;
};

export function useMyTasksViewStateKeys(): MyTasksViewStateKeys {
  return {
    columnVisibility: useViewStateKey(MY_TASKS_COLUMN_VISIBILITY_KEY),
    columnOrder: useViewStateKey(MY_TASKS_COLUMN_ORDER_KEY),
    scroll: useViewStateKey(MY_TASKS_SCROLL_KEY),
    expansion: useViewStateKey(MY_TASKS_EXPANSION_KEY),
  };
}
