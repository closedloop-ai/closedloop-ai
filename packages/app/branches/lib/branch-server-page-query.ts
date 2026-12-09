import type { BranchQueryFilters } from "@repo/api/src/types/branch";
import {
  BRANCH_LIST_MAX_OFFSET,
  BRANCH_LIST_SERVER_PAGE_SIZE,
  BranchListPageMode,
  type BranchListServerPageSize,
  type BranchListSortDirection,
  type BranchListSortKey,
  BranchListSortDirection as SortDirection,
  BranchListSortKey as SortKey,
} from "@repo/api/src/types/branch-list-contract";
import type { PriorityFilterValue } from "@repo/api/src/types/priority-filter";
import { resolveMaxPageIndex } from "@repo/api/src/utils/math";
import { type BranchFilters, selectedPriorityFilterValues } from "./branch-row";

type BranchServerPageQueryInput = {
  filters: BranchFilters;
  page: number;
  pageSize?: BranchListServerPageSize;
  sortKey: BranchListSortKey;
  sortDir: BranchListSortDirection;
  startDate?: string;
  endDate?: string;
};

export function buildBranchServerPageFilters({
  filters,
  page,
  pageSize = BRANCH_LIST_SERVER_PAGE_SIZE,
  sortKey,
  sortDir,
  startDate,
  endDate,
}: BranchServerPageQueryInput): BranchQueryFilters {
  const maxPage = resolveMaxPageIndex(BRANCH_LIST_MAX_OFFSET, pageSize);
  return {
    pageMode: BranchListPageMode.Server,
    limit: pageSize,
    offset: Math.min(Math.max(0, Math.floor(page)), maxPage) * pageSize,
    ...(startDate ? { startDate } : {}),
    ...(endDate ? { endDate } : {}),
    ...optionalValues("names", filters.names),
    ...optionalValues("owners", filters.owners),
    ...optionalValues("statuses", filters.statuses),
    ...optionalValues("pullRequests", filters.pullRequests),
    ...optionalValues("lastActiveRanges", filters.lastActiveRanges),
    ...optionalValues("repositories", filters.repos),
    ...optionalValues("tags", filters.tags),
    ...optionalPriorities(selectedPriorityFilterValues(filters.priorities)),
    ...(filters.locMin === undefined ? {} : { locMin: filters.locMin }),
    ...(filters.locMax === undefined ? {} : { locMax: filters.locMax }),
    sortKey: isBranchListSortKey(sortKey) ? sortKey : SortKey.LastActivity,
    sortDir: isBranchListSortDirection(sortDir) ? sortDir : SortDirection.Desc,
  };
}

function optionalValues<Key extends keyof BranchQueryFilters>(
  key: Key,
  values: string[]
): Partial<Pick<BranchQueryFilters, Key>> {
  return values.length > 0
    ? ({ [key]: values } as Partial<Pick<BranchQueryFilters, Key>>)
    : {};
}

function optionalPriorities(
  values: PriorityFilterValue[]
): Pick<BranchQueryFilters, "priorities"> {
  return values.length > 0 ? { priorities: values } : {};
}

function isBranchListSortKey(value: string): value is BranchListSortKey {
  return Object.values(SortKey).includes(value as BranchListSortKey);
}

function isBranchListSortDirection(
  value: string
): value is BranchListSortDirection {
  return Object.values(SortDirection).includes(
    value as BranchListSortDirection
  );
}
