import type { BranchQueryFilters } from "@repo/api/src/types/branch";
import {
  BranchListGroupField,
  type BranchListGrouping,
} from "@repo/api/src/types/branch-list-contract";
import { isPriority } from "@repo/api/src/types/priority-contract";
import type { PriorityFilterValue } from "@repo/api/src/types/priority-filter";
import { PRIORITY_UNSET_VALUE } from "@repo/api/src/types/search-query";
import type { BranchGroupableColumnId } from "./branch-column-view-model";

const BRANCH_GROUP_FIELD_BY_COLUMN = {
  owner: BranchListGroupField.Owner,
  repo: BranchListGroupField.Repository,
  status: BranchListGroupField.Status,
  priority: BranchListGroupField.Priority,
} as const satisfies Record<BranchGroupableColumnId, BranchListGroupField>;

const GROUP_FIELD_BY_COLUMN: Readonly<
  Record<string, BranchListGroupField | undefined>
> = Object.assign(Object.create(null), BRANCH_GROUP_FIELD_BY_COLUMN);

export function branchServerGrouping(
  primary: string | null | undefined,
  secondary: string | null | undefined
): BranchListGrouping | null {
  const groupBy =
    typeof primary === "string" ? GROUP_FIELD_BY_COLUMN[primary] : undefined;
  if (groupBy === undefined) {
    return null;
  }
  if (typeof secondary !== "string") {
    return { groupBy };
  }
  const secondaryGroupBy = GROUP_FIELD_BY_COLUMN[secondary];
  return secondaryGroupBy === undefined || secondaryGroupBy === groupBy
    ? null
    : { groupBy, secondaryGroupBy };
}

export function branchGroupPopulationFilters(
  filters: BranchQueryFilters
): BranchQueryFilters {
  const { limit: _limit, offset: _offset, ...population } = filters;
  return population;
}

export function branchGroupCellFilters(
  population: BranchQueryFilters,
  grouping: BranchListGrouping,
  groupKey: string | null,
  secondaryGroupKey: string | null | undefined
): BranchQueryFilters | null {
  const narrowed = narrowFilter(population, grouping.groupBy, groupKey);
  if (
    narrowed === null ||
    grouping.secondaryGroupBy === undefined ||
    secondaryGroupKey === undefined
  ) {
    return narrowed;
  }
  return narrowFilter(narrowed, grouping.secondaryGroupBy, secondaryGroupKey);
}

function narrowFilter(
  filters: BranchQueryFilters,
  field: BranchListGroupField,
  key: string | null
): BranchQueryFilters | null {
  switch (field) {
    case BranchListGroupField.Owner:
      return { ...filters, owners: [key ?? ""] };
    case BranchListGroupField.Repository:
      return { ...filters, repositories: [key ?? ""] };
    case BranchListGroupField.Status:
      return { ...filters, statuses: [key ?? ""] };
    case BranchListGroupField.Priority: {
      const priority = priorityFilterValue(key);
      return priority === undefined
        ? null
        : { ...filters, priorities: [priority] };
    }
    default: {
      const unreachable: never = field;
      return unreachable;
    }
  }
}

function priorityFilterValue(
  key: string | null
): PriorityFilterValue | undefined {
  if (key === null) {
    return PRIORITY_UNSET_VALUE;
  }
  return isPriority(key) ? key : undefined;
}
