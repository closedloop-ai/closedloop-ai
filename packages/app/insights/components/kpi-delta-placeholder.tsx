import { CHIP_FOCUS_RING_CLASS } from "@repo/design-system/components/ui/chip";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@repo/design-system/components/ui/tooltip";
import { MinusIcon } from "lucide-react";

export const NO_COMPARISON_LABEL =
  "No prior-period comparison is available for this range.";

export const NO_COMPARISON_CHIP_LABEL = "No comparison";

type KpiDeltaPlaceholderVariant = "pill" | "bare";

export function KpiDeltaPlaceholder({
  variant = "pill",
  reason = NO_COMPARISON_LABEL,
}: {
  variant?: KpiDeltaPlaceholderVariant;
  reason?: string;
} = {}) {
  const chipClassName =
    variant === "pill"
      ? `inline-flex cursor-default items-center gap-1 rounded-full bg-muted px-2 py-0.5 font-medium text-[11px] text-muted-foreground ${CHIP_FOCUS_RING_CLASS}`
      : `inline-flex cursor-default items-center gap-0.5 rounded-sm font-medium text-muted-foreground text-xs ${CHIP_FOCUS_RING_CLASS}`;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          className={chipClassName}
          data-testid="kpi-delta-placeholder"
          type="button"
        >
          <MinusIcon aria-hidden="true" className="size-3" />
          {NO_COMPARISON_CHIP_LABEL}
          <span className="sr-only">{`. ${reason}`}</span>
        </button>
      </TooltipTrigger>
      <TooltipContent className="max-w-[220px]">{reason}</TooltipContent>
    </Tooltip>
  );
}
