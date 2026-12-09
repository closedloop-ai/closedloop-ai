"use client";

import { TableSelectionAnnouncer } from "@repo/design-system/components/ui/table-bulk-action-bar";
import {
  type TableBulkActionDescriptor,
  type TableBulkSelectionControls,
  useTableBulkSelectionControls,
} from "@repo/design-system/components/ui/table-bulk-actions";
import {
  type GridRowSelectionController,
  useGridRowSelection,
} from "@repo/design-system/hooks/use-grid-row-selection";
import type { CountNoun } from "@repo/design-system/lib/count-noun";
import { gridTableV2SelectionProps } from "@repo/design-system/lib/grid-table-v2-selection";
import { type ReactNode, useMemo, useState } from "react";
import type { ProductGridTableV2SelectionProps } from "../product-grid-table-v2";
import { ArtifactBulkActionBar } from "./bulk-action-bar";

export function useListBulkSelection<Row extends { id: string }>({
  actions,
  controller,
  enabled,
  noun,
  reconcileVisibleRows = true,
  rows,
  rowsIncomplete = false,
  rowsLoading = false,
}: {
  actions: ListBulkActions<Row>;

  controller?: GridRowSelectionController;
  enabled: boolean;
  noun: CountNoun;

  reconcileVisibleRows?: boolean;

  rows: readonly Row[];

  rowsLoading?: boolean;

  rowsIncomplete?: boolean;
}): ListBulkSelection<Row> {
  const visibleRowIds = useMemo(() => rows.map((row) => row.id), [rows]);
  const selection = useGridRowSelection<Row>({
    controller,
    reconcileVisibleRows:
      reconcileVisibleRows && !rowsLoading && !rowsIncomplete,
    visibleRowIds,
  });
  const [renderedRowIds, setRenderedRowIds] = useState<{
    pageIds: readonly string[];
    ids: readonly string[];
  } | null>(null);
  const currentRenderedIds =
    renderedRowIds && sameRowIds(renderedRowIds.pageIds, visibleRowIds)
      ? renderedRowIds.ids
      : visibleRowIds;
  const rowsById = new Map(rows.map((row) => [row.id, row]));
  const renderedRows = currentRenderedIds
    .map((id) => rowsById.get(id))
    .filter((row): row is Row => row !== undefined);
  const { selectedIds } = selection;
  const selectedRows = enabled
    ? renderedRows.filter((row) => selectedIds.has(row.id))
    : [];
  const rowIds = selectedRows.map((row) => row.id);
  const selectionControls = useTableBulkSelectionControls(rowIds, {
    clear: selection.clearSelection,
    getGeneration: selection.getSelectionGeneration,
    retain: selection.retainSelection,
  });
  if (!enabled) {
    return { gridSelection: undefined, selectionBand: null, selectedRows: [] };
  }
  const resolvedActions =
    typeof actions === "function" ? actions(selectedRows) : actions;
  return {
    contextSelection: {
      actions: resolvedActions,
      rows: selectedRows,
      selection: selectionControls,
    },
    gridSelection: {
      ...gridTableV2SelectionProps<Row>({
        isRowSelected: (row) => selectedIds.has(row.id),
        onRowSelection: selection.onRowSelection,
        onRowSelectionToggle: selection.toggleRowSelection,
        onRenderedItemsChange: rowsLoading
          ? undefined
          : (renderedItems) => {
              selection.reconcileSelection(
                renderedItems,
                rowsIncomplete ? visibleRowIds : undefined
              );
              const ids = renderedItems.map((row) => row.id);
              setRenderedRowIds((current) =>
                current &&
                sameRowIds(current.pageIds, visibleRowIds) &&
                sameRowIds(current.ids, ids)
                  ? current
                  : { pageIds: visibleRowIds, ids }
              );
            },
        onSelectAllRows: selection.selectAllRows,
      }),
    },

    selectionBand: (
      <>
        <TableSelectionAnnouncer count={selectedRows.length} noun={noun} />
        <ArtifactBulkActionBar
          actions={resolvedActions}
          getSelectionGeneration={selection.getSelectionGeneration}
          minimumSelectedRows={LIST_BULK_RAIL_MINIMUM_ROWS}
          noun={noun}
          onClear={selection.clearSelection}
          onRetainSelection={selection.retainSelection}
          rowIds={rowIds}
        />
      </>
    ),
    selectedRows,
  };
}

export type ListBulkSelection<Row> = {
  gridSelection: ProductGridTableV2SelectionProps<Row> | undefined;

  selectionBand: ReactNode;
  selectedRows: readonly Row[];
  contextSelection?: ListBulkContextSelection<Row>;
};

/** The same registered actions and selection that the list rail reads. */
export type ListBulkContextSelection<Row> = {
  actions: readonly TableBulkActionDescriptor[];
  rows: readonly Row[];
  selection: TableBulkSelectionControls;
};

const LIST_BULK_RAIL_MINIMUM_ROWS = 2;

function sameRowIds(
  left: readonly string[],
  right: readonly string[]
): boolean {
  return (
    left.length === right.length &&
    left.every((id, index) => id === right[index])
  );
}

export type ListBulkActions<Row> =
  | readonly TableBulkActionDescriptor[]
  | ((selectedRows: readonly Row[]) => readonly TableBulkActionDescriptor[]);
