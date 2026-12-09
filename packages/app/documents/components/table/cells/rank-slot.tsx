"use client";

import {
  RankInteractionMode,
  shouldShowRankSlot,
} from "@repo/app/documents/components/table/sort-keys";
import { CHIP_FOCUS_RING_CLASS } from "@repo/design-system/components/ui/chip";
import { GridContextualAction } from "@repo/design-system/components/ui/grid-interaction-contract";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@repo/design-system/components/ui/tooltip";
import { cn } from "@repo/design-system/lib/utils";
import { GripVerticalIcon } from "lucide-react";

export function buildRankSlot(
  mode: RankInteractionMode | undefined,
  dragHandle: React.ReactNode,
  reserveRankSlot: boolean
): React.ReactNode {
  if (shouldShowRankSlot(mode)) {
    return (
      <div
        className={cn(
          "flex h-7 shrink-0 items-center justify-center",
          RANK_SLOT_WIDTH_CLASS
        )}
      >
        <RankSlot dragHandle={dragHandle} mode={mode} />
      </div>
    );
  }
  if (reserveRankSlot) {
    return (
      <div
        aria-hidden="true"
        className={cn(RANK_SLOT_WIDTH_CLASS, "shrink-0")}
      />
    );
  }
  return null;
}

function RankSlot({
  mode,
  dragHandle,
}: {
  mode: RankInteractionMode | undefined;
  dragHandle: React.ReactNode;
}) {
  if (mode === RankInteractionMode.Enabled) {
    return (
      <GridContextualAction asChild legacyReveal="rowGroup">
        {dragHandle}
      </GridContextualAction>
    );
  }
  if (mode === RankInteractionMode.DisabledGrouped) {
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <GridContextualAction asChild legacyReveal="rowGroup">
            <span className="flex h-6 w-6 cursor-not-allowed items-center justify-center text-muted-foreground/40">
              <GripVerticalIcon className="h-4 w-4" />
            </span>
          </GridContextualAction>
        </TooltipTrigger>
        <TooltipContent>{RANK_DISABLED_HINT}</TooltipContent>
      </Tooltip>
    );
  }
  return null;
}

export const RANK_SLOT_WIDTH_CLASS = "w-7";

export const RANK_DRAG_HANDLE_CLASS = `flex h-6 w-6 touch-none cursor-grab items-center justify-center rounded text-muted-foreground opacity-0 touch:opacity-100 hover:bg-muted hover:text-foreground focus-visible:opacity-100 focus-visible:ring-offset-2 focus-visible:ring-offset-background active:cursor-grabbing group-hover/row:opacity-100 ${CHIP_FOCUS_RING_CLASS}`;

export const RANK_DISABLED_HINT = "Disable grouping to reorder";
