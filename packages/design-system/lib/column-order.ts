
export const ColumnMoveDirection = {
  Left: "left",
  Right: "right",
} as const;
export type ColumnMoveDirection =
  (typeof ColumnMoveDirection)[keyof typeof ColumnMoveDirection];

export function moveColumn(
  columnIds: readonly string[],
  fromIndex: number,
  toIndex: number
): string[] {
  const next = [...columnIds];
  const from = clampIndex(fromIndex, next.length);
  const to = clampIndex(toIndex, next.length);
  if (from === to) {
    return next;
  }
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved);
  return next;
}

export function moveColumnByDirection(
  columnIds: readonly string[],
  columnId: string,
  direction: ColumnMoveDirection
): string[] {
  const index = columnIds.indexOf(columnId);
  if (index === -1) {
    return [...columnIds];
  }
  const target =
    direction === ColumnMoveDirection.Left ? index - 1 : index + 1;
  if (target < 0 || target >= columnIds.length) {
    return [...columnIds];
  }
  return moveColumn(columnIds, index, target);
}

export type ColumnMovePlacement = "start" | "left" | "right" | "end";

export function moveColumnPlacement(
  columnIds: readonly string[],
  columnId: string,
  placement: ColumnMovePlacement
): string[] {
  if (placement === "left" || placement === "right") {
    return moveColumnByDirection(
      columnIds,
      columnId,
      placement === "left" ? ColumnMoveDirection.Left : ColumnMoveDirection.Right
    );
  }
  if (!columnIds.includes(columnId)) {
    return [...columnIds];
  }
  const withoutColumn = columnIds.filter((id) => id !== columnId);
  return placement === "start"
    ? [columnId, ...withoutColumn]
    : [...withoutColumn, columnId];
}

export function orderColumns<T extends { id: string }>(
  columns: readonly T[],
  columnOrder?: readonly string[]
): T[] {
  if (!columnOrder || columnOrder.length === 0) {
    return [...columns];
  }
  const byId = new Map(columns.map((column) => [column.id, column]));
  const ordered: T[] = [];
  const seen = new Set<string>();
  for (const id of columnOrder) {
    const column = byId.get(id);
    if (column && !seen.has(id)) {
      ordered.push(column);
      seen.add(id);
    }
  }
  for (const column of columns) {
    if (!seen.has(column.id)) {
      ordered.push(column);
    }
  }
  return ordered;
}

export function mergeColumnOrder(
  allColumnIds: readonly string[],
  visibleOrder: readonly string[]
): string[] {
  const visibleSet = new Set(visibleOrder);
  const remaining = [...visibleOrder];
  const merged: string[] = [];
  const emitted = new Set<string>();
  for (const id of allColumnIds) {
    const next = visibleSet.has(id) ? remaining.shift() : id;
    if (next != null && !emitted.has(next)) {
      merged.push(next);
      emitted.add(next);
    }
  }
  for (const id of remaining) {
    if (!emitted.has(id)) {
      merged.push(id);
      emitted.add(id);
    }
  }
  return merged;
}

function clampIndex(index: number, length: number): number {
  if (length === 0) {
    return 0;
  }
  return Math.max(0, Math.min(index, length - 1));
}

export const ColumnResizeDirection = {
  Shrink: "shrink",
  Grow: "grow",
} as const;
export type ColumnResizeDirection =
  (typeof ColumnResizeDirection)[keyof typeof ColumnResizeDirection];

export const MIN_COLUMN_WIDTH_PX = 60;

export const COLUMN_RESIZE_KEYBOARD_STEP_PX = 16;

export const CARD_FALLBACK_BREAKPOINT = 768;

export function clampColumnWidth(widthPx: number): number {
  if (!Number.isFinite(widthPx)) {
    return MIN_COLUMN_WIDTH_PX;
  }
  return Math.max(MIN_COLUMN_WIDTH_PX, Math.round(widthPx));
}

export function resizeColumnByDirection(
  currentWidthPx: number,
  direction: ColumnResizeDirection
): number {
  const delta =
    direction === ColumnResizeDirection.Shrink
      ? -COLUMN_RESIZE_KEYBOARD_STEP_PX
      : COLUMN_RESIZE_KEYBOARD_STEP_PX;
  return clampColumnWidth(currentWidthPx + delta);
}

export function applyColumnWidths(
  naturalWidths: Readonly<Record<string, number>>,
  persistedWidths?: Readonly<Record<string, number>>
): Record<string, number> {
  const merged: Record<string, number> = { ...naturalWidths };
  if (!persistedWidths) {
    return merged;
  }
  for (const [id, width] of Object.entries(persistedWidths)) {
    if (id in merged) {
      merged[id] = clampColumnWidth(width);
    }
  }
  return merged;
}

export function withMissingColumnsAtCanonicalSlots(
  canonicalOrder: readonly string[],
  columnOrder: readonly string[]
): string[] {
  const next = [...columnOrder];
  if (next.length === 0) {
    return next;
  }
  const persisted = new Set(columnOrder);
  for (const [canonicalIndex, id] of canonicalOrder.entries()) {
    if (persisted.has(id)) {
      continue;
    }
    const predecessors = new Set(canonicalOrder.slice(0, canonicalIndex));
    next.splice(lastIndexOfAny(next, predecessors) + 1, 0, id);
    persisted.add(id);
  }
  return next;
}

function lastIndexOfAny(
  ids: readonly string[],
  candidates: ReadonlySet<string>
): number {
  for (let index = ids.length - 1; index >= 0; index -= 1) {
    if (candidates.has(ids[index])) {
      return index;
    }
  }
  return -1;
}
