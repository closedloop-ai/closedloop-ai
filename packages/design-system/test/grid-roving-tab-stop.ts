import { GRID_CELL_SELECTOR } from "../lib/grid-table-navigation";

const ROVING_TAB_STOP_SELECTOR = `${GRID_CELL_SELECTOR}[tabindex="0"]`;
const ROW_ID_SELECTOR = "[data-grid-row-id]";

export function rovingTabStop(): HTMLElement {
  const cell = globalThis.document.querySelector<HTMLElement>(
    ROVING_TAB_STOP_SELECTOR
  );
  if (!cell) {
    throw new Error("the grid left no cell in the tab order");
  }
  return cell;
}

export function gridCellOf(element: HTMLElement): HTMLElement {
  const cell = element.closest<HTMLElement>(GRID_CELL_SELECTOR);
  if (!cell) {
    throw new Error("element is not inside a grid cell");
  }
  return cell;
}

export function rowIdOfTabStop(): string | undefined {
  return rovingTabStop().closest<HTMLElement>(ROW_ID_SELECTOR)?.dataset
    .gridRowId;
}
