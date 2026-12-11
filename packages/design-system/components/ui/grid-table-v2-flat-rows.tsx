"use client";


import type { GridRowPaintPlan } from "@closedloop-ai/design-system/lib/grid-row-window";
import { AFTER_ROWS_ROW_ID } from "@closedloop-ai/design-system/lib/grid-table-v2-after-row";
import type { GridRenderRow } from "@closedloop-ai/design-system/lib/grid-table-v2-tree";
import { SESSION_REPLAY_BLOCK_PROPS } from "@closedloop-ai/design-system/lib/vocabulary/session-replay-block";
import type { ReactNode } from "react";
import { renderGridTableV2WindowedRows } from "./grid-table-v2-windowed-rows";

export function renderGridTableV2FlatRows<T>({
  afterRowsNode,
  renderAfterRow,
  renderGridItem,
  rows,
  windowed,
}: {
  afterRowsNode: ReactNode | null;
  renderAfterRow: (
    rowId: string,
    node: ReactNode,
    ariaRowIndex?: number
  ) => ReactNode;
  renderGridItem: (row: GridRenderRow<T>) => ReactNode;
  rows: readonly GridRenderRow<T>[];
  windowed: {
    ariaRowCount: number;
    ariaRowIndexOffset: number;
    attachRowsSpacer: (node: HTMLDivElement | null) => void;
    plan: GridRowPaintPlan;
    renderRow: (row: GridRenderRow<T>, ariaRowIndex: number) => ReactNode;
  } | null;
}): ReactNode {
  return (
    <div {...SESSION_REPLAY_BLOCK_PROPS}>
      {windowed
        ? renderGridTableV2WindowedRows({
            attachRowsSpacer: windowed.attachRowsSpacer,
            ariaRowIndexOffset: windowed.ariaRowIndexOffset,
            plan: windowed.plan,
            renderRow: windowed.renderRow,
            rows,
          })
        : rows.map(renderGridItem)}
      {afterRowsNode === null
        ? null
        : renderAfterRow(
            AFTER_ROWS_ROW_ID,
            afterRowsNode,
            windowed ? windowed.ariaRowCount : undefined
          )}
    </div>
  );
}
