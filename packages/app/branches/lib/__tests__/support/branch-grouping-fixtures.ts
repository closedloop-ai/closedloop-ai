import { tableGroupingAxisKey } from "@repo/app/shared/lib/table-collapsed-groups";
import {
  EMPTY_TABLE_GROUPING,
  type TableGroupingState,
  TableGroupOrder,
} from "@repo/design-system/components/ui/table-toolbar-model";

export function branchGrouping(
  fieldId: string,
  order: TableGroupOrder
): TableGroupingState {
  return {
    primary: { fieldId, order, showEmptyGroups: false },
    secondary: EMPTY_TABLE_GROUPING.secondary,
  };
}

export const GROUPED_BY_OWNER: TableGroupingState = branchGrouping(
  "owner",
  TableGroupOrder.Ascending
);
export const GROUPED_BY_REPO: TableGroupingState = branchGrouping(
  "repo",
  TableGroupOrder.Ascending
);

export function requiredAxisKey(grouping: TableGroupingState): string {
  const key = tableGroupingAxisKey(grouping);
  if (key === null) {
    throw new Error("expected grouping to resolve to a real axis key");
  }
  return key;
}
