import {
  BranchListSortDirection,
  BranchListSortKey,
} from "@repo/api/src/types/branch-list-contract";
import {
  type BranchStatusOrdering,
  DEFAULT_BRANCH_STATUS_ORDERING,
} from "@repo/api/src/types/branch-status-order";
import {
  compareListQueryText,
  ListQueryTextOrdering,
} from "@repo/api/src/types/list-query-ordering-semantics";
import {
  PRIORITY_ORDINAL,
  priorityOrdinal,
} from "@repo/api/src/types/search-query";
import { type BranchRow, RENDER_MISSING, shortRepoName } from "./branch-row";

export const BranchSortKey = BranchListSortKey;
export type BranchSortKey = (typeof BranchSortKey)[keyof typeof BranchSortKey];

export const BranchSortDir = BranchListSortDirection;
export type BranchSortDir = (typeof BranchSortDir)[keyof typeof BranchSortDir];

type SortValue = string | number | { repo: string; number: number } | null;

export function sortBranchRows(
  rows: BranchRow[],
  key: BranchSortKey,
  dir: BranchSortDir,
  approved = true,
  ordering: BranchStatusOrdering = DEFAULT_BRANCH_STATUS_ORDERING
): BranchRow[] {
  if (!approved) {
    return sortLegacyBranchRows(rows, key, dir, ordering);
  }
  return [...rows].sort((left, right) => {
    const compared = compareAvailable(
      sortValue(left, key, ordering),
      sortValue(right, key, ordering)
    );
    if (compared !== 0) {
      if (compared === null) {
        return compareMissing(
          sortValue(left, key, ordering),
          sortValue(right, key, ordering)
        );
      }
      return dir === BranchSortDir.Asc ? compared : -compared;
    }
    return compareListQueryText(
      left.canonicalIdentity ?? left.id,
      right.canonicalIdentity ?? right.id,
      ListQueryTextOrdering.Collated
    );
  });
}

function sortLegacyBranchRows(
  rows: BranchRow[],
  key: BranchSortKey,
  dir: BranchSortDir,
  ordering: BranchStatusOrdering
): BranchRow[] {
  const decorated = rows.map((row) => ({
    row,
    sortKey: legacySortValue(row, key, ordering),
  }));
  decorated.sort((left, right) => {
    const compared =
      typeof left.sortKey === "string" && typeof right.sortKey === "string"
        ? compareListQueryText(
            left.sortKey,
            right.sortKey,
            ListQueryTextOrdering.Collated
          )
        : Number(left.sortKey) - Number(right.sortKey);
    return dir === BranchSortDir.Asc ? compared : -compared;
  });
  return decorated.map(({ row }) => row);
}

function legacySortValue(
  row: BranchRow,
  key: BranchSortKey,
  ordering: BranchStatusOrdering
): string | number {
  switch (key) {
    case BranchSortKey.Name:
      return row.branchName;
    case BranchSortKey.Repo:
      return shortRepoName(row.repo);
    case BranchSortKey.Owner:
      return row.owner;
    case BranchSortKey.Status:
      return ordering.rank(row.status) ?? ordering.order.length;
    case BranchSortKey.Changes:
      return (row.additions ?? 0) + (row.deletions ?? 0);
    case BranchSortKey.LastActivity: {
      const occurredAt = row.lastActivityAt
        ? Date.parse(row.lastActivityAt)
        : Number.NEGATIVE_INFINITY;
      return Number.isNaN(occurredAt) ? Number.NEGATIVE_INFINITY : occurredAt;
    }
    case BranchSortKey.Priority:
      return row.priority == null
        ? PRIORITY_MEMBER_COUNT
        : (priorityOrdinal(row.priority) ?? PRIORITY_MEMBER_COUNT);
    default:
      return row.sessionCount;
  }
}

function sortValue(
  row: BranchRow,
  key: BranchSortKey,
  ordering: BranchStatusOrdering
): SortValue {
  switch (key) {
    case BranchSortKey.Name:
      return row.branchName;
    case BranchSortKey.Owner:
      return row.owner;
    case BranchSortKey.Sessions:
      return row.sessionCount;
    case BranchSortKey.Changes:
      return row.additions === null && row.deletions === null
        ? null
        : (row.additions ?? 0) + (row.deletions ?? 0);
    case BranchSortKey.Status:
      return ordering.rank(row.status);
    case BranchSortKey.PullRequest:
      return row.prNumber === null || !row.prRepo
        ? null
        : { repo: row.prRepo, number: row.prNumber };
    case BranchSortKey.LastActivity: {
      if (!row.lastActivityAt) {
        return null;
      }
      const occurredAt = Date.parse(row.lastActivityAt);
      return Number.isNaN(occurredAt) ? null : occurredAt;
    }
    case BranchSortKey.Repo:
      return row.repo === RENDER_MISSING ? null : row.repo;
    case BranchSortKey.Priority:
      return row.priority == null
        ? null
        : (priorityOrdinal(row.priority) ?? null);
    default:
      return null;
  }
}

function compareAvailable(left: SortValue, right: SortValue): number | null {
  if (left === null || right === null) {
    return left === right ? 0 : null;
  }
  if (typeof left === "object" && typeof right === "object") {
    const repository = compareListQueryText(
      left.repo,
      right.repo,
      ListQueryTextOrdering.Collated
    );
    return repository === 0 ? left.number - right.number : repository;
  }
  if (typeof left === "number" && typeof right === "number") {
    return left - right;
  }
  return compareListQueryText(
    String(left),
    String(right),
    ListQueryTextOrdering.Collated
  );
}

const PRIORITY_MEMBER_COUNT = Object.keys(PRIORITY_ORDINAL).length;

function compareMissing(left: SortValue, right: SortValue): number {
  if (left === null && right !== null) {
    return 1;
  }
  if (left !== null && right === null) {
    return -1;
  }
  return 0;
}

export const DEFAULT_BRANCH_SORT_KEY: BranchSortKey =
  BranchSortKey.LastActivity;
export const DEFAULT_BRANCH_SORT_DIR: BranchSortDir = BranchSortDir.Desc;
