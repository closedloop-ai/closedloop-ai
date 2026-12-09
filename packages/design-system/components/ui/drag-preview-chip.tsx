"use client";

import { SESSION_REPLAY_BLOCK_PROPS } from "@closedloop-ai/design-system/lib/vocabulary/session-replay-block";
import { GripVerticalIcon } from "lucide-react";
import { Chip } from "./chip";

export type DragPreviewChipProps = {
  count?: number;
  label: string;
  sourceElement: HTMLElement;
  x: number;
  y: number;
};

export function followDragPreview(
  start: Pick<DragPreviewChipProps, "x" | "y">,
  delta: { x: number; y: number }
): Pick<DragPreviewChipProps, "x" | "y"> {
  return { x: start.x + delta.x, y: start.y + delta.y };
}

export function dragPreviewCount(
  id: string,
  selectedIds: ReadonlySet<string>
): number {
  return selectedIds.has(id) ? selectedIds.size : 1;
}

export function DragPreviewChip({
  count,
  label,
  sourceElement,
  x,
  y,
}: DragPreviewChipProps) {
  const viewportWidth = globalThis.innerWidth;
  const sourceWidth = sourceElement.getBoundingClientRect().width;
  let visibleWidth =
    sourceWidth > 0 ? Math.min(viewportWidth, sourceWidth) : viewportWidth;
  for (
    let ancestor = sourceElement.parentElement;
    ancestor;
    ancestor = ancestor.parentElement
  ) {
    if (ancestor.clientWidth > 0) {
      visibleWidth = Math.min(visibleWidth, ancestor.clientWidth);
    }
  }
  const availableWidth = Math.max(0, Math.min(visibleWidth, viewportWidth - x));

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed z-50 flex items-center gap-2 rounded-md border border-primary bg-background px-2 py-1 text-foreground"
      data-drag-preview-chip
      data-testid="drag-preview-chip"
      {...SESSION_REPLAY_BLOCK_PROPS}
      style={{
        left: x,
        maxWidth: `min(var(--container-sm), ${availableWidth}px)`,
        top: y,
        transform: DRAG_PREVIEW_GRIP_TO_POINTER,
        width: "max-content",
      }}
    >
      <GripVerticalIcon className="size-4 shrink-0" />
      <span className="min-w-0 truncate" data-drag-preview-title>
        {label}
      </span>
      {count !== undefined && count >= 2 ? (
        <Chip data-drag-preview-count size="sm" variant="default">
          {count}
        </Chip>
      ) : null}
    </div>
  );
}

const DRAG_PREVIEW_GRIP_TO_POINTER = "translate(calc(-1px - 1rem), -50%)";
