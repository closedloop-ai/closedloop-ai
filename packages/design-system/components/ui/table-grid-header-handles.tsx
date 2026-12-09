"use client";

import {
  ColumnMoveDirection,
  ColumnResizeDirection,
  clampColumnWidth,
  moveColumn,
  moveColumnByDirection,
  resizeColumnByDirection,
} from "@closedloop-ai/design-system/lib/column-order";
import { cn } from "@closedloop-ai/design-system/lib/utils";
import { GripVerticalIcon } from "lucide-react";
import type { DragEvent, KeyboardEvent, PointerEvent } from "react";
import type {
  TableGridHeaderReorder,
  TableGridHeaderResize,
} from "./table-grid-header";


export const COLUMN_DRAG_DATA_TYPE = "text/x-grid-table-column";

export function ColumnDragHandle({
  columnId,
  label,
  reorder,
}: {
  columnId: string;
  label: string;
  reorder: TableGridHeaderReorder;
}) {
  return (
    <button
      aria-label={`Reorder ${label} column, use arrow keys`}
      className={cn(
        "-translate-y-1/2 -left-0.5 pointer-events-none absolute top-1/2 flex size-3.5 items-center justify-center rounded-sm text-muted-foreground opacity-0 transition-opacity",
        "focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset group-hover/header:opacity-100"
      )}
      onKeyDown={(event) => handleReorderKeyDown(event, columnId, reorder)}
      type="button"
    >
      <GripVerticalIcon className="size-3.5" />
    </button>
  );
}

export function startColumnDrag(
  event: DragEvent<HTMLDivElement>,
  columnId: string
): boolean {
  if (!event.dataTransfer) {
    return false;
  }
  event.dataTransfer.setData(COLUMN_DRAG_DATA_TYPE, columnId);
  event.dataTransfer.effectAllowed = "move";
  return true;
}

export function isColumnDragEvent(event: DragEvent<HTMLDivElement>): boolean {
  return event.dataTransfer?.types.includes(COLUMN_DRAG_DATA_TYPE) === true;
}

export function handleColumnDrop(
  event: DragEvent<HTMLDivElement>,
  reorder: TableGridHeaderReorder,
  targetColumnId: string
) {
  event.preventDefault();
  const draggedId =
    event.dataTransfer?.getData(COLUMN_DRAG_DATA_TYPE) ?? "";
  if (!draggedId || draggedId === targetColumnId) {
    return;
  }
  const fromIndex = reorder.columnOrder.indexOf(draggedId);
  const toIndex = reorder.columnOrder.indexOf(targetColumnId);
  if (fromIndex === -1 || toIndex === -1) {
    return;
  }
  reorder.onReorder(moveColumn(reorder.columnOrder, fromIndex, toIndex));
}

function handleReorderKeyDown(
  event: KeyboardEvent<HTMLButtonElement>,
  columnId: string,
  reorder: TableGridHeaderReorder
) {
  if (event.key === "ArrowLeft") {
    event.preventDefault();
    reorder.onReorder(
      moveColumnByDirection(reorder.columnOrder, columnId, ColumnMoveDirection.Left)
    );
    return;
  }
  if (event.key === "ArrowRight") {
    event.preventDefault();
    reorder.onReorder(
      moveColumnByDirection(reorder.columnOrder, columnId, ColumnMoveDirection.Right)
    );
  }
}

export function ColumnResizeHandle({
  columnId,
  label,
  resize,
  enhancedHeaderInteractions,
}: {
  columnId: string;
  label: string;
  resize: TableGridHeaderResize;
  enhancedHeaderInteractions: boolean;
}) {
  if (!enhancedHeaderInteractions) {
    return (
      <button
        aria-label={`Resize ${label} column, use arrow keys`}
        className={cn(
          "absolute top-0 right-0 z-10 flex h-full w-1.5 cursor-col-resize touch-none items-center justify-center opacity-0 transition-opacity",
          "focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring group-hover/header:opacity-100"
        )}
        data-no-column-drag
        draggable={false}
        onKeyDown={(event) => handleResizeKeyDown(event, columnId, resize)}
        onPointerDown={(event) =>
          handleResizePointerDown(event, columnId, resize)
        }
        type="button"
      >
        <span aria-hidden className="h-4 w-px rounded-full bg-border" />
      </button>
    );
  }
  return (
    <button
      aria-label={`Resize ${label} column, use arrow keys`}
      className={cn(
        "-right-px absolute top-0 z-20 flex h-full w-3 cursor-col-resize touch-none items-center justify-end outline-none",
        "after:h-full after:w-px after:bg-primary after:opacity-0 after:transition-opacity after:duration-100",
        "group-hover/header:after:opacity-40 hover:after:opacity-70 focus-visible:after:opacity-100 active:after:opacity-100"
      )}
      data-no-column-drag
      draggable={false}
      onKeyDown={(event) => handleResizeKeyDown(event, columnId, resize)}
      onPointerDown={(event) => handleResizePointerDown(event, columnId, resize)}
      type="button"
    />
  );
}

function handleResizePointerDown(
  event: PointerEvent<HTMLButtonElement>,
  columnId: string,
  resize: TableGridHeaderResize
) {
  if (event.button !== 0) {
    return;
  }
  event.preventDefault();
  const handle = event.currentTarget;
  const activePointerId = event.pointerId;
  const startX = event.clientX;
  const startWidth = resize.getColumnWidth(columnId);
  const previousCursor = globalThis.document.body.style.cursor;
  const previousUserSelect = globalThis.document.body.style.userSelect;
  globalThis.document.body.style.cursor = "col-resize";
  globalThis.document.body.style.userSelect = "none";
  handle.setPointerCapture(activePointerId);

  let frame: number | null = null;
  let pendingWidth = startWidth;

  const commit = () => {
    frame = null;
    resize.onResize(columnId, pendingWidth);
  };
  const onMove = (moveEvent: globalThis.PointerEvent) => {
    if (moveEvent.pointerId !== activePointerId) {
      return;
    }
    pendingWidth = clampColumnWidth(startWidth + (moveEvent.clientX - startX));
    frame ??= globalThis.requestAnimationFrame(commit);
  };
  const teardown = () => {
    if (frame !== null) {
      globalThis.cancelAnimationFrame(frame);
      frame = null;
    }
    resize.onResize(columnId, pendingWidth);
    handle.removeEventListener("pointermove", onMove);
    handle.removeEventListener("pointerup", onEnd);
    handle.removeEventListener("pointercancel", onEnd);
    handle.removeEventListener("lostpointercapture", teardown);
    globalThis.document.body.style.cursor = previousCursor;
    globalThis.document.body.style.userSelect = previousUserSelect;
  };
  const onEnd = (endEvent: globalThis.PointerEvent) => {
    if (endEvent.pointerId !== activePointerId) {
      return;
    }
    teardown();
  };
  handle.addEventListener("pointermove", onMove);
  handle.addEventListener("pointerup", onEnd);
  handle.addEventListener("pointercancel", onEnd);
  handle.addEventListener("lostpointercapture", teardown);
}

function handleResizeKeyDown(
  event: KeyboardEvent<HTMLButtonElement>,
  columnId: string,
  resize: TableGridHeaderResize
) {
  if (event.key === "ArrowLeft") {
    event.preventDefault();
    resize.onResize(
      columnId,
      resizeColumnByDirection(
        resize.getColumnWidth(columnId),
        ColumnResizeDirection.Shrink
      )
    );
    return;
  }
  if (event.key === "ArrowRight") {
    event.preventDefault();
    resize.onResize(
      columnId,
      resizeColumnByDirection(
        resize.getColumnWidth(columnId),
        ColumnResizeDirection.Grow
      )
    );
  }
}
