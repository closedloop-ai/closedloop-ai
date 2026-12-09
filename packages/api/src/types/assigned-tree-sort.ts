import {
  compareListQueryText,
  ListQueryTextOrdering,
} from "./list-query-ordering-semantics.ts";
import { PRIORITY_VALUES } from "./search-query.ts";

export const AssignedTreeSortKey = {
  Title: "title",
  Type: "type",
  Updated: "updated",
  Assignee: "assignee",
  Slug: "slug",
  Status: "status",
  Priority: "priority",
} as const;
export type AssignedTreeSortKey =
  (typeof AssignedTreeSortKey)[keyof typeof AssignedTreeSortKey];

export const ASSIGNED_TREE_SORT_KEYS: readonly AssignedTreeSortKey[] =
  Object.freeze(Object.values(AssignedTreeSortKey));

export const AssignedTreeSortDirection = {
  Asc: "asc",
  Desc: "desc",
} as const;
export type AssignedTreeSortDirection =
  (typeof AssignedTreeSortDirection)[keyof typeof AssignedTreeSortDirection];

export type AssignedTreeSort = {
  key: AssignedTreeSortKey;
  direction: AssignedTreeSortDirection;
};

export const ASSIGNED_TREE_SORT_TEXT_ORDERING: Readonly<
  Record<Exclude<AssignedTreeSortKey, NonTextSortKey>, ListQueryTextOrdering>
> = Object.freeze({
  [AssignedTreeSortKey.Title]: ListQueryTextOrdering.Collated,
  [AssignedTreeSortKey.Type]: ListQueryTextOrdering.Collated,
  [AssignedTreeSortKey.Assignee]: ListQueryTextOrdering.Collated,
  [AssignedTreeSortKey.Slug]: ListQueryTextOrdering.Natural,
});

export type AssignedTreeSortValues = {
  title: string;
  type: string | null;
  updatedAt: Date;
  assigneeDisplayName: string | null;
  slug: string | null;
  statusLabelRank: number | null;
  priority: string | null;
};

export function compareAssignedTreeSortValues(
  left: AssignedTreeSortValues,
  right: AssignedTreeSortValues,
  sort: AssignedTreeSort
): number {
  if (isDirectedSortKey(sort.key)) {
    return compareDirectedSortValues(left, right, sort);
  }
  const ascending = compareAssignedTreeSortAscending(left, right, sort.key);
  return sort.direction === AssignedTreeSortDirection.Asc
    ? ascending
    : -ascending;
}

function isDirectedSortKey(key: AssignedTreeSortKey): boolean {
  return (
    key === AssignedTreeSortKey.Priority || key === AssignedTreeSortKey.Status
  );
}

function compareDirectedSortValues(
  left: AssignedTreeSortValues,
  right: AssignedTreeSortValues,
  sort: AssignedTreeSort
): number {
  if (sort.key === AssignedTreeSortKey.Priority) {
    return compareRanksAbsentLast(
      priorityRankOrNull(left.priority),
      priorityRankOrNull(right.priority),
      sort.direction
    );
  }
  return compareRanksAbsentLast(
    left.statusLabelRank,
    right.statusLabelRank,
    sort.direction
  );
}

function compareAssignedTreeSortAscending(
  left: AssignedTreeSortValues,
  right: AssignedTreeSortValues,
  key: AssignedTreeSortKey
): number {
  switch (key) {
    case AssignedTreeSortKey.Title:
      return compareSortText(left.title, right.title, key);
    case AssignedTreeSortKey.Type:
      return compareSortText(left.type, right.type, key);
    case AssignedTreeSortKey.Updated:
      return left.updatedAt.getTime() - right.updatedAt.getTime();
    case AssignedTreeSortKey.Assignee:
      return compareSortText(
        left.assigneeDisplayName,
        right.assigneeDisplayName,
        key
      );
    case AssignedTreeSortKey.Slug:
      return compareSortText(left.slug, right.slug, key);
    case AssignedTreeSortKey.Status:
    case AssignedTreeSortKey.Priority:
      return compareDirectedSortValues(left, right, {
        key,
        direction: AssignedTreeSortDirection.Asc,
      });
    default:
      return unrankedSortKey(key);
  }
}

function unrankedSortKey(key: never): number {
  throw new TypeError(`Unsupported assigned-tree sort key: ${String(key)}`);
}

function compareSortText(
  left: string | null,
  right: string | null,
  key: keyof typeof ASSIGNED_TREE_SORT_TEXT_ORDERING
): number {
  const foldsEmpty = key === AssignedTreeSortKey.Slug;
  const hasLeft = left !== null && !(foldsEmpty && left === "");
  const hasRight = right !== null && !(foldsEmpty && right === "");
  if (!(hasLeft || hasRight)) {
    return 0;
  }
  if (!hasLeft) {
    return 1;
  }
  if (!hasRight) {
    return -1;
  }
  return compareListQueryText(
    left,
    right,
    ASSIGNED_TREE_SORT_TEXT_ORDERING[key]
  );
}

export function priorityRankOrNull(priority: string | null): number | null {
  if (priority === null) {
    return null;
  }
  const rank = PRIORITY_RANK_URGENT_FIRST[priority];
  return rank ?? null;
}

const PRIORITY_RANK_URGENT_FIRST: Readonly<Record<string, number>> =
  Object.freeze(
    Object.fromEntries(
      [...PRIORITY_VALUES].reverse().map((priority, index) => [priority, index])
    )
  );

function compareRanksAbsentLast(
  left: number | null,
  right: number | null,
  direction: AssignedTreeSortDirection
): number {
  if (left === null && right === null) {
    return 0;
  }
  if (left === null) {
    return 1;
  }
  if (right === null) {
    return -1;
  }
  const sign = direction === AssignedTreeSortDirection.Asc ? 1 : -1;
  return (left - right) * sign;
}

type NonTextSortKey =
  | typeof AssignedTreeSortKey.Updated
  | typeof AssignedTreeSortKey.Status
  | typeof AssignedTreeSortKey.Priority;
