"use client";

import {
  type RowContextMenu,
  type RowContextMenuRenderer,
  useRowContextMenu,
} from "@closedloop-ai/design-system/components/ui/row-context-menu";
import {
  type GridTableV2TouchSelection,
  useGridTableV2TouchSelection,
} from "@closedloop-ai/design-system/hooks/use-grid-table-v2-touch-selection";
import { findGridTableV2Row } from "@closedloop-ai/design-system/lib/grid-table-v2-responsive";
import type { GridTableV2Group } from "@closedloop-ai/design-system/lib/grid-table-v2-types";

/**
 * A `GridTableV2` row's menu and its touch press (ISS-14491): one menu for the
 * table, and the one press timer that opens it or, in the one-column layout,
 * selects. `enabled` gates selection only.
 */
export function useGridTableV2RowPress<T>({
  enabled,
  getChildren,
  getRowId,
  groups,
  hasSelection,
  items,
  onToggle,
  render,
}: {
  enabled: boolean;
  getChildren?: (item: T) => readonly T[] | undefined;
  getRowId: (item: T) => string;
  groups?: readonly GridTableV2Group<T>[];
  hasSelection: boolean;
  items: readonly T[];
  onToggle?: (item: T) => void;
  render: RowContextMenuRenderer<T> | undefined;
}): {
  rowContextMenu: RowContextMenu<T>;
  touchSelection: GridTableV2TouchSelection<T>;
} {
  const getCurrentItem = (rowId: string) =>
    findGridTableV2Row({ getChildren, getRowId, groups, items, rowId });
  const rowContextMenu = useRowContextMenu(render, (item) =>
    getCurrentItem(getRowId(item))
  );
  const touchSelection = useGridTableV2TouchSelection({
    enabled,
    getCurrentItem,
    getRowId,
    hasSelection,
    onLongPress: rowContextMenu.onRowLongPress,
    onToggle,
  });
  return { rowContextMenu, touchSelection };
}
