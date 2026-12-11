"use client";

import { useIsomorphicLayoutEffect } from "@closedloop-ai/design-system/hooks/use-isomorphic-layout-effect";
import {
  ColumnResizeDirection,
  clampColumnWidth,
  MIN_COLUMN_WIDTH_PX,
  moveColumn,
  resizeColumnByDirection,
} from "@closedloop-ai/design-system/lib/column-order";
import { cn } from "@closedloop-ai/design-system/lib/utils";
import {
  type DragEvent,
  type KeyboardEvent,
  type PointerEvent,
  useRef,
} from "react";
import type {
  TableGridHeaderV2Reorder,
  TableGridHeaderV2Resize,
} from "./table-grid-header-v2";


export const COLUMN_DRAG_DATA_TYPE = "text/x-grid-table-column";

export function handleColumnDrop(
  event: DragEvent<HTMLDivElement>,
  reorder: TableGridHeaderV2Reorder,
  targetColumnId: string
) {
  event.preventDefault();
  const draggedId = event.dataTransfer.getData(COLUMN_DRAG_DATA_TYPE);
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

export function ColumnResizeHandle({
  atScrollEdge,
  columnId,
  label,
  measureRenderedWidth = false,
  resize,
}: {
  /** The final header has no neighboring track to contain an overhang. */
  atScrollEdge?: boolean;
  columnId: string;
  label: string;
  measureRenderedWidth?: boolean;
  resize: TableGridHeaderV2Resize;
}) {
  const configuredWidth = resize.getColumnWidth(columnId);
  const handleRef = useMeasuredResizeHandleName(
    measureRenderedWidth,
    label,
    configuredWidth
  );
  return (
    <button
      aria-label={
        measureRenderedWidth
          ? undefined
          : buildResizeHandleName(label, configuredWidth)
      }
      className={cn(
        "absolute top-0 z-20 flex h-full w-3 cursor-col-resize touch-none items-center outline-none",
        // ISS-14493 IL-30: keep the last divider's hit area inside the grid.
        atScrollEdge ? "right-0 justify-end" : "-right-1.5 justify-center",
        "after:h-full after:w-px after:bg-primary after:opacity-0 after:transition-opacity hover:after:opacity-70 focus-visible:after:opacity-100 active:after:opacity-100"
      )}
      data-no-column-drag
      draggable={false}
      onKeyDown={(event) =>
        handleResizeKeyDown(event, columnId, resize, measureRenderedWidth)
      }
      onPointerDown={(event) =>
        handleResizePointerDown(event, columnId, resize, measureRenderedWidth)
      }
      ref={handleRef}
      type="button"
    />
  );
}

function handleResizePointerDown(
  event: PointerEvent<HTMLButtonElement>,
  columnId: string,
  resize: TableGridHeaderV2Resize,
  measureRenderedWidth: boolean
) {
  if (event.button !== 0) {
    return;
  }
  event.preventDefault();
  const handle = event.currentTarget;
  const activePointerId = event.pointerId;
  const startX = event.clientX;
  const configuredWidth = resize.getColumnWidth(columnId);
  const startWidth = readResizeHeaderWidth(
    measureRenderedWidth ? handle.parentElement : null,
    configuredWidth
  );
  const previousCursor = globalThis.document.body.style.cursor;
  const previousUserSelect = globalThis.document.body.style.userSelect;
  globalThis.document.body.style.cursor = "col-resize";
  globalThis.document.body.style.userSelect = "none";
  handle.setPointerCapture(activePointerId);

  let frame: number | null = null;
  // A press and release without a move keeps the configured width.
  let pendingWidth = configuredWidth;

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
  resize: TableGridHeaderV2Resize,
  measureRenderedWidth: boolean
) {
  if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") {
    return;
  }
  event.preventDefault();
  const width = readResizeHeaderWidth(
    measureRenderedWidth ? event.currentTarget.parentElement : null,
    resize.getColumnWidth(columnId)
  );
  const direction =
    event.key === "ArrowLeft"
      ? ColumnResizeDirection.Shrink
      : ColumnResizeDirection.Grow;
  resize.onResize(columnId, resizeColumnByDirection(width, direction));
}

function buildResizeHandleName(label: string, widthPx: number): string {
  if (!Number.isFinite(widthPx)) {
    return `Resize ${label} column, use arrow keys`;
  }
  const widthPhrase =
    widthPx <= MIN_COLUMN_WIDTH_PX
      ? `${widthPx} pixels wide, minimum`
      : `${widthPx} pixels wide`;
  return `Resize ${label} column, ${widthPhrase}, use arrow keys`;
}

/** The capped lead can change width on scroll without a React render. */
function useMeasuredResizeHandleName(
  enabled: boolean,
  label: string,
  fallbackWidth: number
) {
  const ref = useRef<HTMLButtonElement>(null);
  useIsomorphicLayoutEffect(() => {
    if (!enabled) {
      return;
    }
    const handle = ref.current;
    const header = handle?.parentElement;
    if (!(handle && header)) {
      return;
    }
    const updateName = () => {
      const name = buildResizeHandleName(
        label,
        readResizeHeaderWidth(header, fallbackWidth)
      );
      if (handle.getAttribute("aria-label") !== name) {
        handle.setAttribute("aria-label", name);
      }
    };
    updateName();
    if (typeof globalThis.ResizeObserver === "undefined") {
      return;
    }
    const observer = new globalThis.ResizeObserver(updateName);
    observer.observe(header, { box: "border-box" });
    return () => observer.disconnect();
  }, [enabled, fallbackWidth, label]);
  return ref;
}

function readResizeHeaderWidth(
  header: HTMLElement | null,
  fallbackWidth: number
): number {
  const width = header?.getBoundingClientRect().width;
  return width !== undefined && Number.isFinite(width) && width > 0
    ? Math.round(width)
    : fallbackWidth;
}
