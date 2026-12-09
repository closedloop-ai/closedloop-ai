
import type { Dispatch, SetStateAction } from "react";
import type { GridRowExpansionHandlers } from "./grid-cell-keyboard";
import { collectRenderedGroupItems } from "./grid-table-v2-rows";
import {
  collectExpandableRowIds,
  type ExpandedRowLookup,
  nextExpandedRowIds,
} from "./grid-table-v2-tree";
import type { GridTableV2Group } from "./grid-table-v2-types";

const NO_COLLAPSED_GROUPS: ReadonlySet<string> = new Set<string>();

export function createGridRowExpansionCommands<T>({
  expandedRowIds,
  findRenderedItem,
  getChildren,
  getRowId,
  groups,
  items,
  onRowExpandedChange,
  rowExpansion,
  setInternalExpandedRowIds,
}: {
  expandedRowIds: ExpandedRowLookup;
  findRenderedItem: (rowId: string) => T | undefined;
  getChildren?: (item: T) => readonly T[] | undefined;
  getRowId: (item: T) => string;
  groups?: readonly GridTableV2Group<T>[];
  items: readonly T[];
  onRowExpandedChange?: (item: T, expanded: boolean) => void;
  rowExpansion?: { setExpanded: (rowId: string, expanded: boolean) => void };
  setInternalExpandedRowIds: Dispatch<SetStateAction<Set<string>>>;
}): {
  expansionKeys: GridRowExpansionHandlers | undefined;
  setRowExpanded: (rowId: string, expanded: boolean) => void;
} {
  const setRowExpanded = (rowId: string, expanded: boolean) => {
    if (!getChildren) {
      return;
    }
    if (rowExpansion) {
      rowExpansion.setExpanded(rowId, expanded);
    } else {
      const lineageRootItems: readonly T[] = groups
        ? collectRenderedGroupItems(groups, NO_COLLAPSED_GROUPS)
        : items;
      setInternalExpandedRowIds((previous) =>
        nextExpandedRowIds({
          expandableRowIds: collectExpandableRowIds({
            getChildren,
            getRowId,
            items: lineageRootItems,
          }),
          expanded,
          previous,
          rowId,
        })
      );
    }
    const item = findRenderedItem(rowId);
    if (item) {
      onRowExpandedChange?.(item, expanded);
    }
  };
  const expansionKeys: GridRowExpansionHandlers | undefined = getChildren
    ? {
        canExpandRow: (rowId: string) => {
          const item = findRenderedItem(rowId);
          return item !== undefined && (getChildren(item)?.length ?? 0) > 0;
        },
        isRowExpanded: (rowId: string) => expandedRowIds.has(rowId),
        setRowExpanded,
      }
    : undefined;
  return { expansionKeys, setRowExpanded };
}
