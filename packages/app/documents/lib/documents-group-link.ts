import { GroupByMode } from "@repo/app/documents/lib/group-by";
import {
  EMPTY_TABLE_GROUPING,
  type TableGroupingState,
  TableGroupOrder,
} from "@repo/design-system/components/ui/table-toolbar-model";

export function documentsGroupingState(
  groupBy: GroupByMode
): TableGroupingState {
  if (groupBy === GroupByMode.None) {
    return EMPTY_TABLE_GROUPING;
  }
  return {
    ...EMPTY_TABLE_GROUPING,
    primary: {
      fieldId: groupBy,
      order: TableGroupOrder.Custom,
      showEmptyGroups: false,
    },
  };
}

export const LEGACY_GROUP_SECTIONS_KEY_SUFFIX = "-group-sections";
