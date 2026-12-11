"use client";


import type { GridRowPaintPlan } from "@closedloop-ai/design-system/lib/grid-row-window";
import type { GridRenderRow } from "@closedloop-ai/design-system/lib/grid-table-v2-tree";
import type { ReactNode } from "react";

export const GRID_ROW_SPACER_LEADING = "leading";
export const GRID_ROW_SPACER_TRAILING = "trailing";
export const GRID_ROW_SPACER_GAP = "gap";

export function renderGridTableV2WindowedRows<T>({
  attachRowsSpacer,
  ariaRowIndexOffset,
  plan,
  renderRow,
  rows,
}: {
  attachRowsSpacer: (node: HTMLDivElement | null) => void;
  ariaRowIndexOffset: number;
  plan: GridRowPaintPlan;
  renderRow: (row: GridRenderRow<T>, ariaRowIndex: number) => ReactNode;
  rows: readonly GridRenderRow<T>[];
}): ReactNode {
  const paint = (index: number): ReactNode => {
    const row = rows[index];
    return row === undefined
      ? null
      : renderRow(row, ariaRowIndexOffset + index + 1);
  };
  const painted: ReactNode[] = [];
  if (plan.leadingRetainedIndex !== null) {
    painted.push(paint(plan.leadingRetainedIndex));
  }
  if (plan.gapPadPx > 0 && plan.trailingRetainedIndex === null) {
    painted.push(
      <GridRowSpacer
        heightPx={plan.gapPadPx}
        key={GRID_ROW_SPACER_GAP}
        spacer={GRID_ROW_SPACER_GAP}
      />
    );
  }
  for (let index = plan.startIndex; index < plan.endIndex; index += 1) {
    painted.push(paint(index));
  }
  if (plan.trailingRetainedIndex !== null) {
    if (plan.gapPadPx > 0) {
      painted.push(
        <GridRowSpacer
          heightPx={plan.gapPadPx}
          key={GRID_ROW_SPACER_GAP}
          spacer={GRID_ROW_SPACER_GAP}
        />
      );
    }
    painted.push(paint(plan.trailingRetainedIndex));
  }
  return (
    <>
      <GridRowSpacer
        heightPx={plan.leadingPadPx}
        ref={attachRowsSpacer}
        spacer={GRID_ROW_SPACER_LEADING}
      />
      {painted}
      {plan.trailingPadPx > 0 ? (
        <GridRowSpacer
          heightPx={plan.trailingPadPx}
          spacer={GRID_ROW_SPACER_TRAILING}
        />
      ) : null}
    </>
  );
}

function GridRowSpacer({
  heightPx,
  ref,
  spacer,
}: {
  heightPx: number;
  ref?: (node: HTMLDivElement | null) => void;
  spacer: string;
}) {
  return (
    <div
      aria-hidden
      data-grid-row-spacer={spacer}
      ref={ref}
      style={{ height: heightPx }}
    />
  );
}
