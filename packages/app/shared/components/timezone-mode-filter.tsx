"use client";

import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@repo/design-system/components/ui/tooltip";
import {
  TIMEZONE_MODE_CONTROL_HINT,
  TIMEZONE_MODE_CONTROL_LABEL,
  TIMEZONE_MODE_LABELS,
  TIMEZONE_MODE_SHORT_LABELS,
  TIMEZONE_MODES,
  type TimezoneMode,
} from "../lib/date-window-timezone-mode";
import { DateRangeFilter } from "./date-range-filter";

export function TimezoneModeFilter({
  value,
  onChange,
  className,
}: {
  value: TimezoneMode;
  onChange: (mode: TimezoneMode) => void;
  className?: string;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="inline-flex">
          <DateRangeFilter<TimezoneMode>
            ariaLabel={TIMEZONE_MODE_CONTROL_LABEL}
            className={className}
            labels={TIMEZONE_MODE_LABELS}
            onChange={onChange}
            ranges={TIMEZONE_MODES}
            shortLabels={TIMEZONE_MODE_SHORT_LABELS}
            value={value}
          />
        </span>
      </TooltipTrigger>
      <TooltipContent>{TIMEZONE_MODE_CONTROL_HINT}</TooltipContent>
    </Tooltip>
  );
}
