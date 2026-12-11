"use client";

import type {
  DragCancelEvent,
  DragEndEvent,
  DragMoveEvent,
  DragOverEvent,
  DragStartEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { DndProvider } from "@repo/app/shared/components/dnd-provider";
import {
  DragPreviewChip,
  type DragPreviewChipProps,
  dragPreviewCount,
  followDragPreview,
} from "@repo/design-system/components/ui/drag-preview-chip";
import {
  focusSortableSubtreeHandle,
  sortableSubtreeAnnouncementLabel,
  sortableSubtreeAnnouncements,
} from "@repo/design-system/components/ui/sortable-subtree";
import { type ReactNode, useRef, useState } from "react";
import { createPortal } from "react-dom";

type DocumentsPlacementBodyProps = {
  children: ReactNode;
  enabled: boolean;
  itemIds: string[];
  manualPlacementEnabled: boolean;
  onDragCancel?: (event: DragCancelEvent) => void;
  onDragEnd: (event: DragEndEvent) => void;
  onDragMove?: (event: DragMoveEvent) => void;
  onDragOver?: (event: DragOverEvent) => void;
  selectedIds?: ReadonlySet<string>;
};

export function DocumentsPlacementBody({
  children,
  enabled,
  itemIds,
  manualPlacementEnabled,
  onDragCancel,
  onDragEnd,
  onDragMove,
  onDragOver,
  selectedIds,
}: Readonly<DocumentsPlacementBodyProps>) {
  const suppressNextClick = useRef(false);
  const dragPreviewStart = useRef<DragPreviewChipProps | null>(null);
  const [dragPreview, setDragPreview] = useState<DragPreviewChipProps | null>(
    null
  );
  if (!enabled) {
    return children;
  }
  if (!manualPlacementEnabled) {
    return (
      <DndProvider onDragEnd={onDragEnd}>
        <SortableContext items={itemIds} strategy={verticalListSortingStrategy}>
          {children}
        </SortableContext>
      </DndProvider>
    );
  }
  return (
    <DndProvider
      announcements={sortableSubtreeAnnouncements}
      onDragCancel={(event) => {
        dragPreviewStart.current = null;
        setDragPreview(null);
        suppressNextClick.current = false;
        onDragCancel?.(event);
      }}
      onDragEnd={(event) => {
        dragPreviewStart.current = null;
        setDragPreview(null);
        onDragEnd(event);
        if (event.activatorEvent.type === "pointerdown") {
          focusSortableSubtreeHandle(
            globalThis.document,
            String(event.active.id)
          );
        }
      }}
      onDragMove={(event) => {
        const start = dragPreviewStart.current;
        if (start) {
          setDragPreview({
            ...start,
            ...followDragPreview(start, event.delta),
          });
        }
        onDragMove?.(event);
      }}
      onDragOver={onDragOver}
      onDragStart={(event) => {
        suppressNextClick.current = event.activatorEvent.type === "pointerdown";
        const preview = pointerDragPreview(event, selectedIds);
        dragPreviewStart.current = preview;
        setDragPreview(preview);
      }}
    >
      <SortableContext items={itemIds} strategy={verticalListSortingStrategy}>
        <div
          onClickCapture={(event) => {
            if (!suppressNextClick.current) {
              return;
            }
            event.preventDefault();
            event.stopPropagation();
            suppressNextClick.current = false;
          }}
          onKeyDownCapture={() => {
            suppressNextClick.current = false;
          }}
          onPointerDownCapture={() => {
            suppressNextClick.current = false;
          }}
        >
          {children}
        </div>
      </SortableContext>
      {dragPreview
        ? createPortal(
            <DragPreviewChip {...dragPreview} />,
            globalThis.document.body
          )
        : null}
    </DndProvider>
  );
}

function pointerDragPreview(
  event: DragStartEvent,
  selectedIds: ReadonlySet<string> = new Set()
): DragPreviewChipProps | null {
  const activator = event.activatorEvent;
  const label = sortableSubtreeAnnouncementLabel(event.active);
  if (
    !label ||
    activator.type !== "pointerdown" ||
    !(activator instanceof globalThis.PointerEvent)
  ) {
    return null;
  }
  const handle = Array.from(
    globalThis.document.querySelectorAll<HTMLElement>(
      "[data-sortable-subtree-handle-id]"
    )
  ).find(
    (candidate) =>
      candidate.dataset.sortableSubtreeHandleId === String(event.active.id)
  );
  const row = handle?.closest<HTMLElement>("[data-sortable-subtree-id]");
  if (!(handle && row)) {
    return null;
  }
  return {
    count: dragPreviewCount(String(event.active.id), selectedIds),
    label,
    sourceElement: row,
    x: activator.clientX,
    y: activator.clientY,
  };
}
