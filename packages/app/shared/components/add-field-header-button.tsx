// biome-ignore-all lint/a11y/useSemanticElements: the ARIA grid's trailing header cannot be a native th outside table markup.
"use client";

import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@repo/design-system/components/ui/tooltip";
import {
  type GridChromeCellProps,
  NAVIGABLE_CHROME_CELL_CLASS,
} from "@repo/design-system/lib/grid-table-v2-chrome-rows";
import { cn } from "@repo/design-system/lib/utils";
import { PlusIcon } from "lucide-react";

export function AddFieldHeaderButton({
  columnIndex,
  navigationProps,
  onClick,
}: {
  columnIndex: number;
  navigationProps?: GridChromeCellProps;
  onClick: () => void;
}) {
  return (
    <div
      aria-colindex={columnIndex}
      className={cn(navigationProps && NAVIGABLE_CHROME_CELL_CLASS)}
      role="columnheader"
      tabIndex={-1}
      {...navigationProps}
    >
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            aria-label="Add field"
            className="flex size-full items-center justify-center border-l text-muted-foreground transition-colors hover:bg-muted/40 hover:text-foreground"
            onClick={onClick}
            type="button"
          >
            <PlusIcon aria-hidden className="size-3.5" />
          </button>
        </TooltipTrigger>
        <TooltipContent>Add field</TooltipContent>
      </Tooltip>
    </div>
  );
}
