import type { Priority } from "./common.ts";
import { isPriority } from "./priority-contract.ts";
import { PRIORITY_UNSET_VALUE, PRIORITY_VALUES } from "./search-query.ts";

export type PriorityFilterValue = Priority | typeof PRIORITY_UNSET_VALUE;

export const PRIORITY_FILTER_VALUES: readonly PriorityFilterValue[] = [
  ...PRIORITY_VALUES,
  PRIORITY_UNSET_VALUE,
];

export type PriorityFilterSelection = {
  members: Priority[];
  includesUnset: boolean;
};

export function splitPriorityFilter(
  values: readonly PriorityFilterValue[] | undefined
): PriorityFilterSelection {
  const selected = values ?? [];
  return {
    members: [...new Set(selected.filter(isPriority))],
    includesUnset: selected.includes(PRIORITY_UNSET_VALUE),
  };
}

export function matchesPriorityFilter(
  priority: Priority | null | undefined,
  values: readonly PriorityFilterValue[] | undefined
): boolean {
  if (!values || values.length === 0) {
    return true;
  }
  if (priority === undefined) {
    return false;
  }
  return values.includes(priority ?? PRIORITY_UNSET_VALUE);
}
