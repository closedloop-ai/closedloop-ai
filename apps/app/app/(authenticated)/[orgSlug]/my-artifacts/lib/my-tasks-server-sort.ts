import {
  type AssignedTreeSort,
  AssignedTreeSortDirection,
  AssignedTreeSortKey,
} from "@repo/api/src/types/assigned-tree-sort";
import { SortKey } from "@repo/app/documents/components/table/sort-keys";
import type { SortDirection } from "@repo/app/shared/lib/table-utils";

const SERVER_SORT_KEYS: Record<SortKey, AssignedTreeSortKey | null> = {
  [SortKey.StackRank]: null,
  [SortKey.Title]: AssignedTreeSortKey.Title,
  [SortKey.Type]: AssignedTreeSortKey.Type,
  [SortKey.Updated]: AssignedTreeSortKey.Updated,
  [SortKey.Assignee]: AssignedTreeSortKey.Assignee,
  [SortKey.Priority]: AssignedTreeSortKey.Priority,
  [SortKey.Status]: AssignedTreeSortKey.Status,
  [SortKey.Slug]: AssignedTreeSortKey.Slug,
};

export function toServerSort(
  sortBy: SortKey | null,
  sortDir: SortDirection
): AssignedTreeSort | undefined {
  if (sortBy === null) {
    return undefined;
  }
  const key = SERVER_SORT_KEYS[sortBy];
  if (key === null) {
    return undefined;
  }
  return {
    direction:
      sortDir === "desc"
        ? AssignedTreeSortDirection.Desc
        : AssignedTreeSortDirection.Asc,
    key,
  };
}
