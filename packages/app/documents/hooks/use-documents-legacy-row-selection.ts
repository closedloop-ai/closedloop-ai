"use client";

import { useGridRowSelection } from "@repo/design-system/hooks/use-grid-row-selection";
import type { GridSelectionModifiers } from "@repo/design-system/lib/grid-table-v2-selection";
import { useCallback, useMemo } from "react";

export function useDocumentsLegacyRowSelection({
  paintedRowIds,
  replaceSelection,
  selectedIds,
}: {
  paintedRowIds: readonly string[];
  replaceSelection: (ids: Set<string>) => void;
  selectedIds: ReadonlySet<string>;
}) {
  const controller = useMemo(
    () => ({
      onChange: (next: ReadonlySet<string>) => replaceSelection(new Set(next)),
      selectedIds,
    }),
    [replaceSelection, selectedIds]
  );
  const selection = useGridRowSelection({
    controller,
    reconcileVisibleRows: false,
    visibleRowIds: paintedRowIds,
  });
  const { onRowSelection, toggleRowSelection } = selection;

  return useCallback<DocumentRowSelectionChange>(
    (id, checked, modifiers) =>
      routeRowSelectionChange({
        checked,
        isSelected: selectedIds.has(id),
        modifiers,
        onRowSelection,
        row: { id },
        toggleRowSelection,
      }),
    [onRowSelection, selectedIds, toggleRowSelection]
  );
}

export type DocumentRowSelectionChange = (
  id: string,
  checked: boolean,
  modifiers?: GridSelectionModifiers
) => void;

export function routeRowSelectionChange<Row extends { id: string }>({
  checked,
  isSelected,
  modifiers,
  onRowSelection,
  renderedRows,
  row,
  toggleRowSelection,
}: {
  checked: boolean;
  isSelected: boolean;
  modifiers: GridSelectionModifiers | undefined;
  onRowSelection: (
    row: Row,
    modifiers: GridSelectionModifiers,
    renderedRows?: readonly Row[]
  ) => void;
  renderedRows?: readonly Row[];
  row: Row;
  toggleRowSelection: (row: Row) => void;
}): void {
  if (modifiers?.shiftKey || modifiers?.ctrlKey || modifiers?.metaKey) {
    onRowSelection(row, modifiers, renderedRows);
    return;
  }
  if (checked !== isSelected) {
    toggleRowSelection(row);
  }
}
