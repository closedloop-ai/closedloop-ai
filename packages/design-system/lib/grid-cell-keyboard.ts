
import { ENTERABLE_CONTENT_SELECTOR } from "./grid-cell-tab-stops";
import { normalizedEventKey } from "./keyboard-event-key";
import {
  ARIA_COLUMN_INDEX_ATTRIBUTE,
  GRID_BODY_SELECTOR,
  GRID_CELL_SELECTOR,
  GRID_ROW_SELECTOR,
  GridNavigationKey,
  isGridRowJumpKey,
  ownsItsOwnKeys,
  resolveNextGridCell,
  resolveRowWiseDestinationIndex,
  shouldSkipGridNavigation,
} from "./grid-table-navigation";

type GridCellKeyEvent = {
  key: string;
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  target: EventTarget | null;
  currentTarget: HTMLElement;
  preventDefault: () => void;
};

const GridCellEntryKey = {
  Enter: "Enter",
  F2: "F2",
} as const;
const GRID_CELL_EXIT_KEY = "Escape";

export const GRID_CELL_PRIMARY_EDITOR_SELECTOR = "[data-grid-primary-editor]";

const ENTRY_KEYS: ReadonlySet<string> = new Set(Object.values(GridCellEntryKey));

let openEntry: {
  cell: HTMLElement;
  gridBody: HTMLElement | null;
  position: GridCellPosition | null;
  observer: MutationObserver;
  onFocusOut: (event: FocusEvent) => void;
} | null = null;

type GridCellPosition = { rowIndex: number; columnIndex: number };

function findGridCellEntryTarget(cell: HTMLElement): HTMLElement | null {
  return (
    cell.querySelector<HTMLElement>(GRID_CELL_PRIMARY_EDITOR_SELECTOR) ??
    cell.querySelector<HTMLElement>(ENTERABLE_CONTENT_SELECTOR)
  );
}

function enterGridCell(cell: HTMLElement): boolean {
  const target = findGridCellEntryTarget(cell);
  if (!target) {
    return false;
  }
  releaseGridCellEntry();
  target.focus();
  if (cell.ownerDocument.activeElement !== target) {
    return false;
  }
  const gridBody = cell.closest<HTMLElement>(GRID_BODY_SELECTOR);
  const observer = new MutationObserver(() => restoreEnteredCellFocus(cell));
  observer.observe(cell, { childList: true, subtree: true });
  if (gridBody) {
    observer.observe(gridBody, { childList: true, subtree: true });
  }
  const onFocusOut = (event: FocusEvent) => {
    const next = event.relatedTarget;
    if (next instanceof Node && cell.contains(next)) {
      return;
    }
    releaseGridCellEntry();
  };
  cell.addEventListener("focusout", onFocusOut);
  openEntry = {
    cell,
    gridBody,
    observer,
    onFocusOut,
    position: locateGridCell(cell, gridBody),
  };
  return true;
}

function exitGridCell(cell: HTMLElement): boolean {
  const active = cell.ownerDocument.activeElement;
  if (active === null || active === cell || !cell.contains(active)) {
    return false;
  }
  cell.focus();
  releaseGridCellEntry();
  return true;
}

export function handleGridCellEntryKeyDown(event: {
  key: string;
  target: EventTarget | null;
  currentTarget: HTMLElement;
  preventDefault: () => void;
}): boolean {
  const cell = event.currentTarget;
  if (event.key === GRID_CELL_EXIT_KEY) {
    if (!canExitOnEscape(event.target) || !exitGridCell(cell)) {
      return false;
    }
    event.preventDefault();
    return true;
  }
  if (!ENTRY_KEYS.has(event.key)) {
    return false;
  }
  if (event.target !== cell) {
    if (event.key === GridCellEntryKey.F2 && exitGridCell(cell)) {
      event.preventDefault();
      return true;
    }
    return true;
  }
  if (!enterGridCell(cell)) {
    return false;
  }
  event.preventDefault();
  return true;
}

function releaseGridCellEntry(): void {
  if (!openEntry) {
    return;
  }
  openEntry.observer.disconnect();
  openEntry.cell.removeEventListener("focusout", openEntry.onFocusOut);
  openEntry = null;
}

function canExitOnEscape(target: EventTarget | null): boolean {
  return !ownsItsOwnKeys(target);
}

function restoreEnteredCellFocus(cell: HTMLElement): void {
  const entry = openEntry;
  if (entry?.cell !== cell) {
    return;
  }
  const active = cell.ownerDocument.activeElement;
  if (active !== null && active !== cell.ownerDocument.body) {
    return;
  }
  if (cell.isConnected) {
    cell.focus();
    return;
  }
  const survivor = findSurvivingGridCell(entry);
  releaseGridCellEntry();
  survivor?.focus();
}

export function handleGridCellKeyDown<E extends GridCellKeyEvent>(
  event: E,
  onKeyboardNavigate?: (rowId: string, event: E) => void,
  selection?: GridSelectionHandlers,
  expansion?: GridRowExpansionHandlers,
  windowedRows?: GridWindowedRowNavigation<E>,
  homeEndByRow = false
) {
  if (handleGridCellEntryKeyDown(event)) {
    return;
  }
  if (selection && handleGridSelectionKeyDown(event, selection)) {
    return;
  }
  if (expansion && handleGridRowExpansionKeyDown(event, expansion)) {
    return;
  }
  if (
    shouldSkipGridNavigation(event.key, event.target, {
      altKey: event.altKey,
      ctrlKey: event.ctrlKey,
      metaKey: event.metaKey,
    })
  ) {
    return;
  }
  if (windowedRows && moveToWindowedRow(event, windowedRows)) {
    return;
  }
  const nextCell = resolveNextGridCell(event.currentTarget, event.key, {
    ctrlKey: event.ctrlKey,
    homeEndByRow,
  });
  if (!nextCell) {
    return;
  }
  event.preventDefault();
  if (nextCell === event.currentTarget) {
    return;
  }
  nextCell.focus();
  const nextRowId =
    nextCell.closest<HTMLElement>(GRID_ROW_SELECTOR)?.dataset.gridRowId;
  if (nextRowId && onKeyboardNavigate) {
    onKeyboardNavigate(nextRowId, event);
  } else {
    nextCell.click();
  }
}

const GridSelectionKey = {
  SelectAll: "a",
  ToggleRow: " ",
} as const;

export type GridSelectionHandlers = {
  onSelectAllRows?: () => void;
  onToggleRowSelection?: (rowId: string) => void;
};

function handleGridSelectionKeyDown<E extends GridCellKeyEvent>(
  event: E,
  handlers: GridSelectionHandlers
): boolean {
  const cell = event.currentTarget;
  if (event.target !== cell || event.altKey) {
    return false;
  }
  if (event.key === GridSelectionKey.ToggleRow) {
    if (event.ctrlKey || event.metaKey || event.shiftKey) {
      return false;
    }
    const rowId = cell.closest<HTMLElement>("[data-grid-row]")?.dataset
      .gridRowId;
    if (!(rowId && handlers.onToggleRowSelection)) {
      return false;
    }
    event.preventDefault();
    handlers.onToggleRowSelection(rowId);
    return true;
  }
  const isSelectAllChord =
    normalizedEventKey(event) === GridSelectionKey.SelectAll &&
    (event.ctrlKey || event.metaKey) &&
    !event.shiftKey;
  if (!(isSelectAllChord && handlers.onSelectAllRows)) {
    return false;
  }
  event.preventDefault();
  handlers.onSelectAllRows();
  return true;
}

function locateGridCell(
  cell: HTMLElement,
  gridBody: HTMLElement | null
): GridCellPosition | null {
  const row = cell.closest<HTMLElement>(GRID_ROW_SELECTOR);
  if (!(row && gridBody)) {
    return null;
  }
  const rowIndex = Array.from(
    gridBody.querySelectorAll<HTMLElement>(GRID_ROW_SELECTOR)
  ).indexOf(row);
  const columnIndex = Array.from(
    row.querySelectorAll<HTMLElement>(GRID_CELL_SELECTOR)
  ).indexOf(cell);
  if (rowIndex === -1 || columnIndex === -1) {
    return null;
  }
  return { rowIndex, columnIndex };
}

function findSurvivingGridCell(entry: {
  gridBody: HTMLElement | null;
  position: GridCellPosition | null;
}): HTMLElement | null {
  const { gridBody, position } = entry;
  if (!gridBody?.isConnected) {
    return null;
  }
  const rows = Array.from(
    gridBody.querySelectorAll<HTMLElement>(GRID_ROW_SELECTOR)
  );
  const row = rows[clampIndex(position?.rowIndex ?? 0, rows.length)];
  if (!row) {
    return null;
  }
  const cells = Array.from(
    row.querySelectorAll<HTMLElement>(GRID_CELL_SELECTOR)
  );
  return cells[clampIndex(position?.columnIndex ?? 0, cells.length)] ?? null;
}

function clampIndex(index: number, length: number): number {
  return Math.min(Math.max(index, 0), length - 1);
}

export type GridRowExpansionHandlers = {
  canExpandRow: (rowId: string) => boolean;
  isRowExpanded: (rowId: string) => boolean;
  setRowExpanded: (rowId: string, expanded: boolean) => void;
};

function handleGridRowExpansionKeyDown<E extends GridCellKeyEvent>(
  event: E,
  handlers: GridRowExpansionHandlers
): boolean {
  const cell = event.currentTarget;
  if (event.target !== cell || hasAnyModifier(event)) {
    return false;
  }
  const expand = event.key === GridNavigationKey.ArrowRight;
  if (!(expand || event.key === GridNavigationKey.ArrowLeft)) {
    return false;
  }
  const rowId = cell.closest<HTMLElement>(GRID_ROW_SELECTOR)?.dataset.gridRowId;
  if (
    rowId === undefined ||
    !handlers.canExpandRow(rowId) ||
    handlers.isRowExpanded(rowId) === expand
  ) {
    return false;
  }
  event.preventDefault();
  handlers.setRowExpanded(rowId, expand);
  return true;
}

function hasAnyModifier(event: {
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
}): boolean {
  return event.altKey || event.ctrlKey || event.metaKey || event.shiftKey;
}

export type GridWindowedRowNavigation<E> = {
  rowCount: number;
  indexOfRow: (rowId: string) => number;
  focusRow: (destination: GridWindowedRowDestination, event: E) => void;
};

export type GridWindowedRowDestination = {
  index: number;
  columnIndex: string | null;
  rowEdge: "start" | "end" | null;
};

function moveToWindowedRow<E extends GridCellKeyEvent>(
  event: E,
  windowedRows: GridWindowedRowNavigation<E>
): boolean {
  const cell = event.currentTarget;
  const rowId = cell.closest<HTMLElement>(GRID_ROW_SELECTOR)?.dataset.gridRowId;
  if (rowId === undefined) {
    return false;
  }
  const index = resolveRowWiseDestinationIndex({
    key: event.key,
    modifiers: { ctrlKey: event.ctrlKey },
    rowCount: windowedRows.rowCount,
    rowIndex: windowedRows.indexOfRow(rowId),
  });
  if (index === null) {
    return false;
  }
  const isExtreme =
    event.ctrlKey && isGridRowJumpKey(event.key, { ctrlKey: true });
  event.preventDefault();
  windowedRows.focusRow(
    {
      columnIndex: isExtreme
        ? null
        : cell.getAttribute(ARIA_COLUMN_INDEX_ATTRIBUTE),
      index,
      rowEdge: isExtreme ? resolveExtremeRowEdge(event.key) : null,
    },
    event
  );
  return true;
}

function resolveExtremeRowEdge(key: string): "start" | "end" {
  return key === GridNavigationKey.Home ? "start" : "end";
}
