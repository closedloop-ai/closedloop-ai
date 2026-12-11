"use client";


import {
  ARIA_COLUMN_INDEX_ATTRIBUTE,
  GRID_BODY_SELECTOR,
  GRID_CELL_SELECTOR,
  GRID_ROW_SELECTOR,
} from "@closedloop-ai/design-system/lib/grid-table-navigation";
import type {
  GridWindowedRowDestination,
  GridWindowedRowNavigation,
} from "@closedloop-ai/design-system/lib/grid-cell-keyboard";
import type { GridRowWindow } from "@closedloop-ai/design-system/lib/grid-row-window";
import type { GridRenderRow } from "@closedloop-ai/design-system/lib/grid-table-v2-tree";
import { type KeyboardEvent, useCallback, useEffect, useRef } from "react";

type PendingGridRowFocus = Pick<
  GridWindowedRowDestination,
  "columnIndex" | "rowEdge"
> & {
  rowId: string;
  selectsOnLanding: boolean;
};

export function useGridWindowedRowNavigation<T>({
  attachRowsAnchor,
  enabled,
  leadingChromeRowIds,
  onRowKeyboardNavigate,
  renderedItems,
  rows,
  rowWindow,
  scrollRowIntoView,
  trailingChromeRowIds,
}: {
  attachRowsAnchor: (node: HTMLElement | null) => void;
  enabled: boolean;
  leadingChromeRowIds: readonly string[];
  onRowKeyboardNavigate?: (
    item: T,
    event: KeyboardEvent<HTMLDivElement>,
    renderedItems: readonly T[]
  ) => void;
  renderedItems: readonly T[];
  rows: readonly GridRenderRow<T>[];
  rowWindow: GridRowWindow;
  scrollRowIntoView: (index: number) => void;
  trailingChromeRowIds: readonly string[];
}): {
  attachRowsSpacer: (node: HTMLDivElement | null) => void;
  windowedRows:
    | GridWindowedRowNavigation<KeyboardEvent<HTMLDivElement>>
    | undefined;
} {
  const pendingRowFocus = useRef<PendingGridRowFocus | null>(null);
  const rowsParent = useRef<HTMLElement | null>(null);
  const attachRowsSpacer = useCallback(
    (node: HTMLDivElement | null) => {
      rowsParent.current = node?.closest<HTMLElement>(GRID_BODY_SELECTOR) ?? null;
      attachRowsAnchor(node);
    },
    [attachRowsAnchor]
  );
  const focusPendingRow = () => {
    const pending = pendingRowFocus.current;
    const body = rowsParent.current;
    if (!(pending && body)) {
      return;
    }
    const row = Array.from(
      body.querySelectorAll<HTMLElement>(GRID_ROW_SELECTOR)
    ).find((candidate) => candidate.dataset.gridRowId === pending.rowId);
    if (!row) {
      return;
    }
    pendingRowFocus.current = null;
    const cell = resolveRowLandingCell(row, pending);
    cell?.focus();
    if (cell && pending.selectsOnLanding && onRowKeyboardNavigate === undefined) {
      cell.click();
    }
  };
  useEffect(() => {
    focusPendingRow();
    pendingRowFocus.current = null;
  }, [rowWindow]);
  if (!enabled) {
    return { attachRowsSpacer, windowedRows: undefined };
  }
  const leadCount = leadingChromeRowIds.length;
  const focusRow = (
    destination: GridWindowedRowDestination,
    event: KeyboardEvent<HTMLDivElement>
  ) => {
    const dataIndex = destination.index - leadCount;
    const row = rows[dataIndex];
    const rowId = row
      ? row.rowId
      : resolveChromeRowId(
          destination.index,
          leadingChromeRowIds,
          trailingChromeRowIds,
          rows.length
        );
    if (rowId === undefined) {
      return;
    }
    pendingRowFocus.current = {
      columnIndex: destination.columnIndex,
      rowEdge: destination.rowEdge,
      rowId,
      selectsOnLanding: row !== undefined,
    };
    if (row) {
      scrollRowIntoView(dataIndex);
    }
    focusPendingRow();
    if (row) {
      onRowKeyboardNavigate?.(row.item, event, renderedItems);
    }
  };
  return {
    attachRowsSpacer,
    windowedRows: {
      focusRow,
      indexOfRow: (rowId: string) =>
        resolveRowIndex(
          rowId,
          leadingChromeRowIds,
          rows,
          trailingChromeRowIds
        ),
      rowCount: leadCount + rows.length + trailingChromeRowIds.length,
    },
  };
}

function resolveRowIndex<T>(
  rowId: string,
  leadingChromeRowIds: readonly string[],
  rows: readonly GridRenderRow<T>[],
  trailingChromeRowIds: readonly string[]
): number {
  const leading = leadingChromeRowIds.indexOf(rowId);
  if (leading !== -1) {
    return leading;
  }
  const dataIndex = rows.findIndex((row) => row.rowId === rowId);
  if (dataIndex !== -1) {
    return leadingChromeRowIds.length + dataIndex;
  }
  const trailing = trailingChromeRowIds.indexOf(rowId);
  return trailing === -1
    ? -1
    : leadingChromeRowIds.length + rows.length + trailing;
}

function resolveChromeRowId(
  index: number,
  leadingChromeRowIds: readonly string[],
  trailingChromeRowIds: readonly string[],
  rowCount: number
): string | undefined {
  if (index < leadingChromeRowIds.length) {
    return leadingChromeRowIds[index];
  }
  return trailingChromeRowIds[index - leadingChromeRowIds.length - rowCount];
}

function resolveRowLandingCell(
  row: HTMLElement,
  pending: PendingGridRowFocus
): HTMLElement | null {
  const cells = Array.from(
    row.querySelectorAll<HTMLElement>(GRID_CELL_SELECTOR)
  );
  if (pending.rowEdge !== null) {
    return (pending.rowEdge === "start" ? cells.at(0) : cells.at(-1)) ?? null;
  }
  const sameColumn =
    pending.columnIndex === null
      ? undefined
      : cells.find(
          (cell) =>
            cell.getAttribute(ARIA_COLUMN_INDEX_ATTRIBUTE) ===
            pending.columnIndex
        );
  return sameColumn ?? cells.at(0) ?? null;
}
