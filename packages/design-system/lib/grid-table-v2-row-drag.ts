
import { isGridChromeRowId } from "./grid-table-v2-chrome-rows";
import type { GridSelectionModifiers } from "./grid-table-v2-selection";

export const GRID_SELECTABLE_ROW_SELECTOR = "[data-grid-selectable-row]";

export function queryGridDataRows(root: ParentNode): HTMLElement[] {
  return Array.from(
    root.querySelectorAll<HTMLElement>("[data-grid-row][data-grid-row-id]")
  ).filter((row) => !isGridChromeRowId(row.dataset.gridRowId ?? ""));
}

export function queryGridSelectableRows(root: ParentNode): HTMLElement[] {
  return Array.from(
    root.querySelectorAll<HTMLElement>(GRID_SELECTABLE_ROW_SELECTOR)
  );
}

export const ROW_DRAG_ANCHOR_MODIFIERS: GridSelectionModifiers = {
  ctrlKey: false,
  metaKey: false,
  shiftKey: false,
};

export const ROW_DRAG_EXTEND_MODIFIERS: GridSelectionModifiers = {
  ctrlKey: false,
  metaKey: false,
  shiftKey: true,
};

export function resolveDragRowIdAtPoint(
  gridBody: HTMLElement,
  clientY: number
): string | null {
  const rows = Array.from(
    gridBody.querySelectorAll<HTMLElement>(GRID_SELECTABLE_ROW_SELECTOR)
  );
  let previous: HTMLElement | null = null;
  for (const row of rows) {
    const bounds = row.getBoundingClientRect();
    if (clientY < bounds.top) {
      return rowIdOf(previous ?? row);
    }
    if (clientY <= bounds.bottom) {
      return rowIdOf(row);
    }
    previous = row;
  }
  return previous === null ? null : rowIdOf(previous);
}

function rowIdOf(row: HTMLElement): string | null {
  return row.dataset.gridRowId ?? null;
}
