
export const GRID_CELL_SELECTOR = "[data-grid-cell]";

export const GRID_ROW_SELECTOR = "[data-grid-row]";

export const GRID_BODY_SELECTOR = "[data-grid-body]";

export const INTERACTIVE_CELL_CONTENT_SELECTOR =
  "button, a, input, textarea, select, [role='button'], [role='checkbox'], [role='menuitem'], [data-no-row-select]";

export const ROW_SELECTION_SURFACE_SELECTOR = "[data-row-selection-surface]";

export const GRID_NAV_TABLE_ROLE = "grid";
export const GRID_NAV_CELL_ROLE = "gridcell";

export const GridNavigationKey = {
  ArrowDown: "ArrowDown",
  ArrowLeft: "ArrowLeft",
  ArrowRight: "ArrowRight",
  ArrowUp: "ArrowUp",
  End: "End",
  Home: "Home",
  PageDown: "PageDown",
  PageUp: "PageUp",
} as const;
export type GridNavigationKey =
  (typeof GridNavigationKey)[keyof typeof GridNavigationKey];

const NAVIGATION_KEYS: ReadonlySet<string> = new Set(
  Object.values(GridNavigationKey)
);

const CTRL_CHORD_KEYS: ReadonlySet<string> = new Set([
  GridNavigationKey.End,
  GridNavigationKey.Home,
]);

export const GRID_PAGE_ROW_COUNT = 10;

export function isInteractiveRowClickTarget(target: Element): boolean {
  if (target.closest(ROW_SELECTION_SURFACE_SELECTOR)) {
    return false;
  }
  return target.closest(INTERACTIVE_CELL_CONTENT_SELECTOR) != null;
}

export function focusCellFromRowClick(target: Element): HTMLElement | null {
  const cell = target.closest<HTMLElement>(GRID_CELL_SELECTOR);
  if (cell) {
    cell.focus();
    return cell;
  }
  if (!target.closest('[role="gridcell"]')) {
    return null;
  }
  const row = target.closest<HTMLElement>("[data-grid-row]");
  const cells = row?.querySelectorAll<HTMLElement>(GRID_CELL_SELECTOR);
  const fallback = cells?.item(cells.length - 1) ?? null;
  fallback?.focus({ preventScroll: true });
  return fallback;
}

export function resolveNextGridCell(
  currentCell: HTMLElement,
  key: string,
  modifiers: { ctrlKey?: boolean; homeEndByRow?: boolean } = {}
): HTMLElement | null {
  const row = currentCell.closest<HTMLElement>(GRID_ROW_SELECTOR);
  const table = row?.closest<HTMLElement>(GRID_BODY_SELECTOR);
  if (!(row && table)) {
    return null;
  }
  const rowCells = Array.from(
    row.querySelectorAll<HTMLElement>(GRID_CELL_SELECTOR)
  );
  const cellIndex = rowCells.indexOf(currentCell);
  if (cellIndex === -1) {
    return null;
  }
  const withinRow = resolveWithinRow(rowCells, cellIndex, key, modifiers);
  if (withinRow !== undefined) {
    return withinRow;
  }
  const rows = Array.from(
    table.querySelectorAll<HTMLElement>(GRID_ROW_SELECTOR)
  );
  const targetRow = resolveTargetRow(rows, rows.indexOf(row), key, modifiers);
  if (!targetRow) {
    return null;
  }
  const targetCells = Array.from(
    targetRow.querySelectorAll<HTMLElement>(GRID_CELL_SELECTOR)
  );
  if (
    modifiers.homeEndByRow === true &&
    modifiers.ctrlKey !== true &&
    (key === GridNavigationKey.Home || key === GridNavigationKey.End)
  ) {
    return targetCells.at(0) ?? null;
  }
  if (modifiers.ctrlKey === true && CTRL_CHORD_KEYS.has(key)) {
    const extreme =
      key === GridNavigationKey.Home ? targetCells.at(0) : targetCells.at(-1);
    return extreme ?? null;
  }
  return (
    findCellInSameColumn(targetCells, currentCell) ??
    targetCells[cellIndex] ??
    targetCells.at(-1) ??
    null
  );
}

export function shouldSkipGridNavigation(
  key: string,
  target: EventTarget | null,
  modifiers: { altKey: boolean; ctrlKey: boolean; metaKey: boolean }
): boolean {
  if (modifiers.altKey || modifiers.metaKey) {
    return true;
  }
  if (!NAVIGATION_KEYS.has(key)) {
    return true;
  }
  if (modifiers.ctrlKey && !CTRL_CHORD_KEYS.has(key)) {
    return true;
  }
  return ownsItsOwnKeys(target);
}

export function ownsItsOwnKeys(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement
  );
}

function resolveWithinRow(
  rowCells: readonly HTMLElement[],
  cellIndex: number,
  key: string,
  modifiers: { ctrlKey?: boolean; homeEndByRow?: boolean }
): HTMLElement | null | undefined {
  if (key === GridNavigationKey.ArrowLeft) {
    return rowCells[cellIndex - 1] ?? null;
  }
  if (key === GridNavigationKey.ArrowRight) {
    return rowCells[cellIndex + 1] ?? null;
  }
  if (modifiers.ctrlKey === true || modifiers.homeEndByRow === true) {
    return undefined;
  }
  if (key === GridNavigationKey.Home) {
    return rowCells.at(0) ?? null;
  }
  if (key === GridNavigationKey.End) {
    return rowCells.at(-1) ?? null;
  }
  return undefined;
}

export function isGridRowJumpKey(
  key: string,
  modifiers: { ctrlKey?: boolean }
): boolean {
  if (modifiers.ctrlKey === true) {
    return CTRL_CHORD_KEYS.has(key);
  }
  return (
    key === GridNavigationKey.PageUp || key === GridNavigationKey.PageDown
  );
}

export function resolveRowWiseDestinationIndex({
  key,
  modifiers,
  rowCount,
  rowIndex,
}: {
  key: string;
  modifiers: { ctrlKey?: boolean };
  rowCount: number;
  rowIndex: number;
}): number | null {
  if (rowIndex === -1 || rowCount <= 0) {
    return null;
  }
  if (modifiers.ctrlKey === true && CTRL_CHORD_KEYS.has(key)) {
    return key === GridNavigationKey.Home ? 0 : rowCount - 1;
  }
  const destination =
    steppedRowIndex(rowIndex, key) ?? pageRowIndex(rowCount, rowIndex, key);
  if (destination === null) {
    return null;
  }
  return destination >= 0 && destination < rowCount ? destination : null;
}

function resolveTargetRow(
  rows: readonly HTMLElement[],
  rowIndex: number,
  key: string,
  modifiers: { ctrlKey?: boolean; homeEndByRow?: boolean }
): HTMLElement | null {
  if (
    modifiers.homeEndByRow === true &&
    modifiers.ctrlKey !== true &&
    (key === GridNavigationKey.Home || key === GridNavigationKey.End)
  ) {
    return key === GridNavigationKey.Home
      ? (rows.at(0) ?? null)
      : (rows.at(-1) ?? null);
  }
  const destination = resolveRowWiseDestinationIndex({
    key,
    modifiers,
    rowCount: rows.length,
    rowIndex,
  });
  return destination === null ? null : rows[destination] ?? null;
}

function steppedRowIndex(rowIndex: number, key: string): number | null {
  if (key === GridNavigationKey.ArrowUp) {
    return rowIndex - 1;
  }
  if (key === GridNavigationKey.ArrowDown) {
    return rowIndex + 1;
  }
  return null;
}

function pageRowIndex(
  rowCount: number,
  rowIndex: number,
  key: string
): number | null {
  if (key === GridNavigationKey.PageUp) {
    return Math.max(0, rowIndex - GRID_PAGE_ROW_COUNT);
  }
  if (key === GridNavigationKey.PageDown) {
    return Math.min(rowCount - 1, rowIndex + GRID_PAGE_ROW_COUNT);
  }
  return null;
}

export const ARIA_COLUMN_INDEX_ATTRIBUTE = "aria-colindex";

function findCellInSameColumn(
  targetCells: readonly HTMLElement[],
  currentCell: HTMLElement
): HTMLElement | null {
  const columnIndex = currentCell.getAttribute(ARIA_COLUMN_INDEX_ATTRIBUTE);
  if (columnIndex === null) {
    return null;
  }
  return (
    targetCells.find(
      (cell) => cell.getAttribute(ARIA_COLUMN_INDEX_ATTRIBUTE) === columnIndex
    ) ?? null
  );
}

export const GRID_TREE_NAV_TABLE_ROLE = "treegrid";
