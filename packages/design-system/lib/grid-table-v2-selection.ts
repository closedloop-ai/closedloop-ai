
import type { GridTableV2SelectionProps } from "@closedloop-ai/design-system/lib/grid-table-v2-types";
import { formatGridCardSelectionLabel } from "@closedloop-ai/design-system/lib/grid-table-aria";

export type GridSelectionModifiers = {
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
};

export type GridRowSelection = {
  readonly anchorId: string | null;
  readonly selectedIds: ReadonlySet<string>;
};

export const EMPTY_GRID_ROW_SELECTION: GridRowSelection = {
  anchorId: null,
  selectedIds: new Set<string>(),
};

export function resolveGridRowSelection(
  current: GridRowSelection,
  rowId: string,
  modifiers: GridSelectionModifiers,
  renderedRowIds: readonly string[]
): GridRowSelection {
  const range = resolveRange(current.anchorId, rowId, modifiers, renderedRowIds);
  if (range) {
    return { anchorId: current.anchorId, selectedIds: new Set(range) };
  }
  if (modifiers.ctrlKey || modifiers.metaKey) {
    return toggleGridRowSelection(current, rowId);
  }
  return { anchorId: rowId, selectedIds: new Set([rowId]) };
}

export function toggleGridRowSelection(
  current: GridRowSelection,
  rowId: string
): GridRowSelection {
  const selectedIds = new Set(current.selectedIds);
  if (selectedIds.has(rowId)) {
    selectedIds.delete(rowId);
  } else {
    selectedIds.add(rowId);
  }
  return { anchorId: rowId, selectedIds };
}

export function selectAllGridRows(
  renderedRowIds: readonly string[]
): GridRowSelection {
  return {
    anchorId: renderedRowIds.at(0) ?? null,
    selectedIds: new Set(renderedRowIds),
  };
}

function resolveRange(
  anchorId: string | null,
  rowId: string,
  modifiers: GridSelectionModifiers,
  renderedRowIds: readonly string[]
): string[] | null {
  if (!modifiers.shiftKey) {
    return null;
  }
  const anchorIndex = renderedRowIds.indexOf(anchorId ?? "");
  const targetIndex = renderedRowIds.indexOf(rowId);
  if (anchorId === null || anchorIndex < 0 || targetIndex < 0) {
    return null;
  }
  return renderedRowIds.slice(
    Math.min(anchorIndex, targetIndex),
    Math.max(anchorIndex, targetIndex) + 1
  );
}

export function reconcileGridRowSelection(
  current: GridRowSelection,
  rowIds: readonly string[]
): GridRowSelection {
  const present = new Set(rowIds);
  const anchorId =
    current.anchorId !== null && present.has(current.anchorId)
      ? current.anchorId
      : null;
  const kept = new Set<string>();
  for (const id of current.selectedIds) {
    if (present.has(id)) {
      kept.add(id);
    }
  }
  const selectedIds =
    kept.size === current.selectedIds.size ? current.selectedIds : kept;
  if (anchorId === current.anchorId && selectedIds === current.selectedIds) {
    return current;
  }
  return { anchorId, selectedIds };
}

export function gridTableV2SelectionProps<T>({
  getCardLabel,
  isRowSelected,
  onRowSelection,
  onRowSelectionToggle,
  onRenderedItemsChange,
  onSelectAllRows,
}: {
  getCardLabel?: (item: T) => string;
  isRowSelected: (item: T) => boolean;
  onRowSelection: (
    item: T,
    modifiers: GridSelectionModifiers,
    renderedItems?: readonly T[]
  ) => void;
  onRowSelectionToggle?: (item: T) => void;
  onRenderedItemsChange?: (items: readonly T[]) => void;
  onSelectAllRows?: (items: readonly T[]) => void;
}): GridTableV2SelectionProps<T> {
  return {
    enableRowRangeDrag: true,
    getCardSelectionLabel: getCardLabel
      ? (item, selected) => formatGridCardSelectionLabel(getCardLabel(item), selected)
      : undefined,
    isRowSelected,
    onRowClick: onRowSelection,
    onRowKeyboardNavigate: onRowSelection,
    onRowRangeDrag: onRowSelection,
    onRowSelectionToggle,
    onRenderedItemsChange,
    onSelectAllRows,
  };
}
