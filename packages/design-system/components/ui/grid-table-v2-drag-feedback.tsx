"use client";

import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import type { DragEvent, MutableRefObject } from "react";
import { createPortal } from "react-dom";
import { hideNativeDragImage } from "@closedloop-ai/design-system/lib/grid-row-drag-image";
import {
  DragPreviewChip,
  type DragPreviewChipProps,
  followDragPreview,
} from "./drag-preview-chip";

export type GridRowDropPlacement = "before" | "inside" | "after";

export type DragPreviewController = {
  hide: () => void;
  show: (next: DragPreviewChipProps, pointer: { x: number; y: number }) => void;
};

export const DragPreviewHost = forwardRef<
  DragPreviewController,
  {
    onDocumentDragOver?: (event: globalThis.DragEvent) => void;
  }
>(function DragPreviewHost({ onDocumentDragOver }, ref) {
    const [preview, setPreview] = useState<DragPreviewChipProps | null>(null);
    const dragStart = useRef<{
      chip: DragPreviewChipProps;
      pointer: { x: number; y: number };
    } | null>(null);
    const onDocumentDragOverRef = useRef(onDocumentDragOver);
    onDocumentDragOverRef.current = onDocumentDragOver;
    const showing = preview !== null;
    useEffect(() => {
      if (!showing) {
        return;
      }
      const follow = (event: globalThis.DragEvent) => {
        const { clientX, clientY } = event;
        const start = dragStart.current;
        setPreview((current) => {
          if (!(current && start)) {
            return current;
          }
          const { x, y } = followDragPreview(start.chip, {
            x: clientX - start.pointer.x,
            y: clientY - start.pointer.y,
          });
          return current.x === x && current.y === y
            ? current
            : { ...current, x, y };
        });
        onDocumentDragOverRef.current?.(event);
      };
      globalThis.document.addEventListener("dragover", follow, true);
      return () =>
        globalThis.document.removeEventListener("dragover", follow, true);
    }, [showing]);
    useImperativeHandle(
      ref,
      () => ({
        hide: () => setPreview(null),
        show: (next, pointer) => {
          dragStart.current = { chip: next, pointer };
          setPreview(next);
        },
      }),
      []
    );
    return preview
      ? createPortal(
          <DragPreviewChip {...preview} />,
          globalThis.document.body
        )
      : null;
});

export type RowDropIndicator = {
  element: HTMLElement;
  id: string;
  placement: GridRowDropPlacement;
};

export function useRowDropIndicator() {
  const current = useRef<RowDropIndicator | null>(null);
  const groupTarget = useRef<HTMLElement | null>(null);
  const clearGroup = () => {
    groupTarget.current?.removeAttribute(GROUP_DROP_TARGET_ATTRIBUTE);
    groupTarget.current = null;
  };
  const clear = () => {
    current.current?.element.removeAttribute("data-row-drop");
    current.current = null;
    clearGroup();
  };
  const markGroup = (band: HTMLElement) => {
    const header = band.querySelector<HTMLElement>(GROUP_HEADER_SELECTOR);
    if (header === groupTarget.current) {
      return;
    }
    clear();
    header?.setAttribute(GROUP_DROP_TARGET_ATTRIBUTE, "target");
    groupTarget.current = header;
  };
  const set = (next: RowDropIndicator) => {
    const previous = current.current;
    if (
      previous?.element === next.element &&
      previous.placement === next.placement
    ) {
      return;
    }
    clear();
    next.element.setAttribute("data-row-drop", next.placement);
    current.current = next;
  };
  const releaseUnlessOver = (target: EventTarget | null) => {
    clearGroup();
    if (
      current.current &&
      !(
        target instanceof globalThis.Node &&
        current.current.element.contains(target)
      )
    ) {
      clear();
    }
  };
  return { clear, current, markGroup, releaseUnlessOver, set };
}

export function showRowDragPreview(
  controller: DragPreviewController | null,
  event: DragEvent<HTMLElement>,
  label: string,
  count?: number
): HTMLElement {
  const source = event.currentTarget;
  source.dataset.dragging = "true";
  controller?.show(
    {
      count,
      label,
      sourceElement: source,
      x: event.clientX,
      y: event.clientY,
    },
    { x: event.clientX, y: event.clientY }
  );
  hideNativeDragImage(event.dataTransfer);
  return source;
}

const GROUP_HEADER_SELECTOR = "[data-grid-group-toggle]";
const GROUP_DROP_TARGET_ATTRIBUTE = "data-group-drop";

const NEST_DRAG_OFFSET_PX = 24;

export function buildRowDropProps<T>({
  canDropOnRow,
  clearDragPreview,
  draggedItemRef,
  indicator,
  onRowDrop,
  row,
  rowDragStartX,
}: {
  canDropOnRow?: (
    dragged: T,
    target: T,
    placement: GridRowDropPlacement
  ) => boolean;
  clearDragPreview: () => void;
  draggedItemRef: MutableRefObject<T | undefined>;
  indicator: ReturnType<typeof useRowDropIndicator>;
  onRowDrop: (dragged: T, target: T, placement: GridRowDropPlacement) => void;
  row: { readonly item: T; readonly rowId: string };
  rowDragStartX: MutableRefObject<number>;
}): {
  onDragOver: (event: DragEvent<HTMLElement>) => void;
  onDrop: (event: DragEvent<HTMLElement>) => void;
} {
  return {
    onDragOver: (event) => {
      const targetElement = event.currentTarget;
      const dragged = draggedItemRef.current;
      if (!dragged) {
        return;
      }
      const rect = targetElement.getBoundingClientRect();
      const y = event.clientY - rect.top;
      let placement: GridRowDropPlacement = y < rect.height / 2 ? "before" : "after";
      if (
        event.clientX - rowDragStartX.current > NEST_DRAG_OFFSET_PX &&
        y > rect.height / 4 &&
        y < (rect.height * 3) / 4
      ) {
        placement = "inside";
      }
      if (
        dragged === row.item ||
        canDropOnRow?.(dragged, row.item, placement) === false
      ) {
        event.stopPropagation();
        event.dataTransfer.dropEffect = "none";
        indicator.clear();
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      indicator.set({ element: targetElement, id: row.rowId, placement });
    },
    onDrop: (event) => {
      const dragged = draggedItemRef.current;
      const target = indicator.current.current;
      if (dragged) {
        event.preventDefault();
        event.stopPropagation();
      }
      if (
        dragged &&
        target?.id === row.rowId &&
        canDropOnRow?.(dragged, row.item, target.placement) !== false
      ) {
        event.preventDefault();
        event.stopPropagation();
        onRowDrop(dragged, row.item, target.placement);
      }
      indicator.clear();
      draggedItemRef.current = undefined;
      clearDragPreview();
    },
  };
}
