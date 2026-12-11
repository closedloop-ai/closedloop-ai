"use client";

import { manualReorderHandleLabel } from "@repo/app/shared/lib/manual-reorder-handle-label";
import { CHIP_FOCUS_RING_CLASS } from "@repo/design-system/components/ui/chip";
import { GridRowDragHandle } from "@repo/design-system/components/ui/grid-row-drag-handle";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@repo/design-system/components/ui/tooltip";
import { type KeyboardEvent, useRef, useState } from "react";

export function ListRowDragHandle({
  onKeyDown,
  rowLabel,
  tabStop = true,
}: {
  onKeyDown?: (event: KeyboardEvent<HTMLButtonElement>) => void;
  rowLabel: string;
  tabStop?: boolean;
}) {
  const [tooltipOpen, setTooltipOpen] = useState(false);
  const dragging = useRef(false);
  const label = manualReorderHandleLabel(rowLabel);
  return (
    <Tooltip
      disableHoverableContent
      onOpenChange={(next) => setTooltipOpen(next && !dragging.current)}
      open={tooltipOpen}
    >
      <TooltipTrigger asChild>
        <GridRowDragHandle
          aria-label={label}
          className={`touch-none text-muted-foreground/40 opacity-0 touch:opacity-100 transition-colors focus-visible:opacity-100 focus-visible:ring-offset-2 focus-visible:ring-offset-background group-hover:opacity-100 ${CHIP_FOCUS_RING_CLASS}`}
          data-preserve-artifact-selection=""
          draggable
          legacyReveal="row"
          onDragEnd={() => {
            dragging.current = false;
          }}
          onDragStart={() => {
            dragging.current = true;
            setTooltipOpen(false);
          }}
          onKeyDown={onKeyDown}
          onPointerMove={() => {
            dragging.current = false;
          }}
          tabIndex={tabStop ? undefined : -1}
        />
      </TooltipTrigger>
      <TooltipContent className="data-[state=closed]:!animate-none">
        {label}
      </TooltipContent>
    </Tooltip>
  );
}
