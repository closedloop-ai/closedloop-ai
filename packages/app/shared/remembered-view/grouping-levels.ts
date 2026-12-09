import type { TableGroupingState } from "@repo/design-system/components/ui/table-toolbar-model";
import type { Dispatch, SetStateAction } from "react";
import { buildGrouping } from "../components/table-toolbar-controls";

export type GroupingLevels = Parameters<typeof buildGrouping>[0];

export function groupingLevels(grouping: TableGroupingState): GroupingLevels {
  return {
    groupBy: grouping.primary.fieldId ?? "none",
    groupOrder: grouping.primary.order,
    secondaryGroupBy: grouping.secondary.fieldId ?? "none",
    secondaryGroupOrder: grouping.secondary.order,
    showEmptyGroups: grouping.primary.showEmptyGroups,
    showEmptySubgroups: grouping.secondary.showEmptyGroups,
  };
}

export function groupingLevelSetters(
  setGrouping: Dispatch<SetStateAction<TableGroupingState>>
) {
  const level = (patch: Partial<GroupingLevels>) =>
    setGrouping((current) =>
      buildGrouping({ ...groupingLevels(current), ...patch })
    );
  return {
    setGroupBy: (groupBy: string) => level({ groupBy }),
    setGroupOrder: (groupOrder: GroupingLevels["groupOrder"]) =>
      level({ groupOrder }),
    setSecondaryGroupBy: (secondaryGroupBy: string) =>
      level({ secondaryGroupBy }),
    setSecondaryGroupOrder: (
      secondaryGroupOrder: GroupingLevels["secondaryGroupOrder"]
    ) => level({ secondaryGroupOrder }),
    setShowEmptyGroups: (showEmptyGroups: boolean) =>
      level({ showEmptyGroups }),
    setShowEmptySubgroups: (showEmptySubgroups: boolean) =>
      level({ showEmptySubgroups }),
  };
}

export function distinctGrouping(
  grouping: TableGroupingState
): TableGroupingState {
  const { primary, secondary } = grouping;
  return primary.fieldId !== null && secondary.fieldId === primary.fieldId
    ? { ...grouping, secondary: { ...secondary, fieldId: null } }
    : grouping;
}
