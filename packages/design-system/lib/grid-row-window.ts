
export const GRID_TABLE_ROW_HEIGHT_PX = 44;

export const GRID_ROW_WINDOW_MIN_OVERSCAN_ROWS = 8;

export type GridRowWindow = {
  startIndex: number;
  endIndex: number;
  leadingPadPx: number;
  trailingPadPx: number;
};

export function wholeGridRowPopulation(rowCount: number): GridRowWindow {
  const count = toRowCount(rowCount);
  return {
    startIndex: 0,
    endIndex: count,
    leadingPadPx: 0,
    trailingPadPx: 0,
  };
}

export function resolveGridRowWindow({
  overscanRows,
  rowCount,
  rowHeightPx = GRID_TABLE_ROW_HEIGHT_PX,
  rowsOffsetPx = 0,
  scrollTop,
  viewportHeightPx,
}: {
  overscanRows?: number;
  rowCount: number;
  rowHeightPx?: number;
  rowsOffsetPx?: number;
  scrollTop: number;
  viewportHeightPx: number;
}): GridRowWindow {
  const count = toRowCount(rowCount);
  const rowHeight = toPositiveLength(rowHeightPx);
  const viewportHeight = toPositiveLength(viewportHeightPx);
  if (count === 0 || rowHeight === null || viewportHeight === null) {
    return wholeGridRowPopulation(count);
  }
  const offsetIntoRows =
    toNonNegativeLength(scrollTop) - toNonNegativeLength(rowsOffsetPx);
  const firstVisible = Math.floor(Math.max(0, offsetIntoRows) / rowHeight);
  const visibleRows = Math.ceil(viewportHeight / rowHeight) + 1;
  const overscan = resolveOverscanRows(overscanRows, visibleRows);
  const startIndex = clampIndex(firstVisible - overscan, count);
  const endIndex = Math.max(
    startIndex,
    clampIndex(firstVisible + visibleRows + overscan, count)
  );
  return {
    startIndex,
    endIndex,
    leadingPadPx: startIndex * rowHeight,
    trailingPadPx: (count - endIndex) * rowHeight,
  };
}

export function resolveGridRowScrollTop({
  index,
  rowCount,
  rowHeightPx = GRID_TABLE_ROW_HEIGHT_PX,
  rowsOffsetPx = 0,
  scrollTop,
  stickyInsetPx = 0,
  viewportHeightPx,
}: {
  index: number;
  rowCount: number;
  rowHeightPx?: number;
  rowsOffsetPx?: number;
  scrollTop: number;
  stickyInsetPx?: number;
  viewportHeightPx: number;
}): number | null {
  const count = toRowCount(rowCount);
  const rowHeight = toPositiveLength(rowHeightPx);
  const viewportHeight = toPositiveLength(viewportHeightPx);
  if (count === 0 || rowHeight === null || viewportHeight === null) {
    return null;
  }
  const offset = toNonNegativeLength(rowsOffsetPx);
  const stickyInset = toNonNegativeLength(stickyInsetPx);
  const currentTop = toNonNegativeLength(scrollTop);
  const rowTop = offset + clampIndex(index, count - 1) * rowHeight;
  if (rowTop < currentTop + stickyInset) {
    return Math.max(0, rowTop - stickyInset);
  }
  const rowBottom = rowTop + rowHeight;
  if (rowBottom > currentTop + viewportHeight) {
    return rowBottom - viewportHeight;
  }
  return null;
}

export function seedGridRowWindow(rowCount: number): GridRowWindow {
  const count = toRowCount(rowCount);
  const endIndex = Math.min(count, GRID_ROW_WINDOW_MIN_OVERSCAN_ROWS);
  return {
    startIndex: 0,
    endIndex,
    leadingPadPx: 0,
    trailingPadPx: (count - endIndex) * GRID_TABLE_ROW_HEIGHT_PX,
  };
}

export function isSameGridRowWindow(
  left: GridRowWindow,
  right: GridRowWindow
): boolean {
  return (
    left.startIndex === right.startIndex &&
    left.endIndex === right.endIndex &&
    left.leadingPadPx === right.leadingPadPx &&
    left.trailingPadPx === right.trailingPadPx
  );
}

function resolveOverscanRows(
  overscanRows: number | undefined,
  visibleRows: number
): number {
  if (overscanRows === undefined) {
    return Math.max(GRID_ROW_WINDOW_MIN_OVERSCAN_ROWS, visibleRows);
  }
  return Math.max(0, Math.trunc(toNonNegativeLength(overscanRows)));
}

function toRowCount(value: number): number {
  return Number.isFinite(value) ? Math.max(0, Math.trunc(value)) : 0;
}

function toPositiveLength(value: number): number | null {
  return Number.isFinite(value) && value > 0 ? value : null;
}

function toNonNegativeLength(value: number): number {
  return Number.isFinite(value) ? Math.max(0, value) : 0;
}

function clampIndex(index: number, ceiling: number): number {
  return Math.min(Math.max(index, 0), Math.max(0, ceiling));
}

export type GridRowPaintPlan = {
  leadingPadPx: number;
  leadingRetainedIndex: number | null;
  gapPadPx: number;
  startIndex: number;
  endIndex: number;
  trailingRetainedIndex: number | null;
  trailingPadPx: number;
};

export function resolveGridRowPaintPlan({
  retainedIndex,
  rowCount,
  rowWindow,
}: {
  retainedIndex: number | null;
  rowCount: number;
  rowWindow: GridRowWindow;
}): GridRowPaintPlan {
  const count = toRowCount(rowCount);
  const plan: GridRowPaintPlan = {
    leadingPadPx: rowWindow.leadingPadPx,
    leadingRetainedIndex: null,
    gapPadPx: 0,
    startIndex: rowWindow.startIndex,
    endIndex: rowWindow.endIndex,
    trailingRetainedIndex: null,
    trailingPadPx: rowWindow.trailingPadPx,
  };
  if (
    retainedIndex === null ||
    !Number.isInteger(retainedIndex) ||
    retainedIndex < 0 ||
    retainedIndex >= count ||
    (retainedIndex >= rowWindow.startIndex && retainedIndex < rowWindow.endIndex)
  ) {
    return plan;
  }
  const rowHeight = inferRowHeightPx(rowWindow, count);
  if (rowHeight === null) {
    return plan;
  }
  if (retainedIndex < rowWindow.startIndex) {
    return {
      ...plan,
      leadingPadPx: retainedIndex * rowHeight,
      leadingRetainedIndex: retainedIndex,
      gapPadPx: (rowWindow.startIndex - retainedIndex - 1) * rowHeight,
    };
  }
  return {
    ...plan,
    gapPadPx: (retainedIndex - rowWindow.endIndex) * rowHeight,
    trailingRetainedIndex: retainedIndex,
    trailingPadPx: (count - retainedIndex - 1) * rowHeight,
  };
}

function inferRowHeightPx(
  rowWindow: GridRowWindow,
  rowCount: number
): number | null {
  const height =
    rowWindow.startIndex > 0
      ? rowWindow.leadingPadPx / rowWindow.startIndex
      : rowWindow.trailingPadPx / Math.max(1, rowCount - rowWindow.endIndex);
  return toPositiveLength(height);
}

export function collectPaintedRows<R>(
  rows: readonly R[],
  plan: GridRowPaintPlan
): R[] {
  const indexes = [
    ...(plan.leadingRetainedIndex === null ? [] : [plan.leadingRetainedIndex]),
    ...Array.from(
      { length: Math.max(0, plan.endIndex - plan.startIndex) },
      (_unused, offset) => plan.startIndex + offset
    ),
    ...(plan.trailingRetainedIndex === null
      ? []
      : [plan.trailingRetainedIndex]),
  ];
  const painted: R[] = [];
  for (const index of indexes) {
    const row = rows[index];
    if (row) {
      painted.push(row);
    }
  }
  return painted;
}
