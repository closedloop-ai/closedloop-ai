"use client";

import {
  type RowContextMenu,
  type RowContextMenuRenderer,
  useRowContextMenu,
} from "@closedloop-ai/design-system/components/ui/row-context-menu";
import { useGridTableV2TouchSelection } from "@closedloop-ai/design-system/hooks/use-grid-table-v2-touch-selection";
import { GRID_TABLE_V2_ROW_TOUCH_PRESS_CLASS } from "@closedloop-ai/design-system/lib/grid-table-v2-constants";
import type { KeyboardEvent, MouseEvent, PointerEvent } from "react";

/**
 * The row menu for a table whose rows carry no touch selection of their own
 * (ISS-14491 Q-010, Q-012): right-click, Shift+F10 or the Menu key, and a
 * touch long-press timed by the grid's one press owner, which opens the menu
 * and changes no selection.
 */
export function useRowPressMenu<T>({
  getRowId,
  items,
  render,
}: {
  getRowId: (item: T) => string;
  items: readonly T[];
  render: RowContextMenuRenderer<T> | undefined;
}): {
  className: string | undefined;
  menu: RowContextMenu<T>["menu"];
  props: (item: T) => {
    onClickCapture: (event: MouseEvent<HTMLDivElement>) => void;
    onContextMenu: (event: MouseEvent<HTMLDivElement>) => void;
    onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => void;
    onPointerCancel: (event: PointerEvent<HTMLDivElement>) => void;
    onPointerDown: (event: PointerEvent<HTMLDivElement>) => void;
    onPointerMove: (event: PointerEvent<HTMLDivElement>) => void;
    onPointerUp: (event: PointerEvent<HTMLDivElement>) => void;
  };
} {
  const rowContextMenu = useRowContextMenu(render);
  const press = useGridTableV2TouchSelection<T>({
    enabled: false,
    getCurrentItem: (rowId) => items.find((item) => getRowId(item) === rowId),
    getRowId,
    hasSelection: false,
    onLongPress: rowContextMenu.onRowLongPress,
  });
  return {
    className: render ? GRID_TABLE_V2_ROW_TOUCH_PRESS_CLASS : undefined,
    menu: rowContextMenu.menu,
    props: (item) => ({
      onClickCapture: press.onClickCapture,
      onContextMenu: (event) => {
        press.onContextMenu(event);
        rowContextMenu.onRowContextMenu(item, event);
      },
      onKeyDown: (event) => rowContextMenu.onRowKeyDown(item, event),
      onPointerCancel: press.onPointerCancel,
      onPointerDown: (event) => {
        rowContextMenu.onRowPointerDown(event);
        press.onPointerDown(item, event);
      },
      onPointerMove: press.onPointerMove,
      onPointerUp: press.onPointerUp,
    }),
  };
}
