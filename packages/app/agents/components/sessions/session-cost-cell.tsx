"use client";

import { CHIP_FOCUS_RING_CLASS } from "@repo/design-system/components/ui/chip";
import { GridEmptyValue } from "@repo/design-system/components/ui/grid-table";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@repo/design-system/components/ui/tooltip";
import { CostAvailability } from "../../lib/cost-availability";

export function SessionCostCell({
  availability,
  label,
  tooltip,
}: {
  availability: CostAvailability;
  label: string;
  tooltip?: string | null;
}) {
  if (availability === CostAvailability.NoUsage) {
    return <GridEmptyValue />;
  }
  if (tooltip) {
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            className={`${SESSION_COST_TEXT_CLASS} cursor-default rounded-sm ${CHIP_FOCUS_RING_CLASS}`}
            data-testid={SESSION_COST_CELL_TEST_ID}
            type="button"
          >
            {label}
          </button>
        </TooltipTrigger>
        <TooltipContent className="max-w-xs break-words">
          {tooltip}
        </TooltipContent>
      </Tooltip>
    );
  }
  return (
    <span
      className={SESSION_COST_TEXT_CLASS}
      data-testid={SESSION_COST_CELL_TEST_ID}
    >
      {label}
    </span>
  );
}

const SESSION_COST_TEXT_CLASS = "text-sm tabular-nums";

export const SESSION_COST_CELL_TEST_ID = "session-cost-cell";
