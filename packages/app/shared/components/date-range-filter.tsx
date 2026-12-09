"use client";

import {
  ToggleGroup,
  ToggleGroupItem,
} from "@repo/design-system/components/ui/toggle-group";
import { cn } from "@repo/design-system/lib/utils";
import {
  DATE_RANGE_LABELS,
  DATE_RANGE_SHORT_LABELS,
  DATE_RANGES,
  type DateRange,
} from "../lib/format-utils";
import { DATE_RANGE_FILTER_ARIA_LABEL } from "./date-range-filter-labels";

export function DateRangeFilter<Range extends string = DateRange>({
  value,
  onChange,
  className,
  ranges = DATE_RANGES as unknown as readonly Range[],
  labels = DATE_RANGE_LABELS as unknown as Record<Range, string>,
  shortLabels = DATE_RANGE_SHORT_LABELS as unknown as Record<Range, string>,
  ariaLabel = DATE_RANGE_FILTER_ARIA_LABEL,
}: {
  value: Range | "";
  onChange: (range: Range) => void;
  className?: string;
  ranges?: readonly Range[];
  labels?: Record<Range, string>;
  shortLabels?: Record<Range, string>;
  ariaLabel?: string;
}) {
  return (
    <ToggleGroup
      aria-label={ariaLabel}
      className={cn(className)}
      onValueChange={(next) => {
        if (next) {
          onChange(next as Range);
        }
      }}
      type="single"
      value={value}
      variant="outline"
    >
      {ranges.map((range) => (
        <ToggleGroupItem
          aria-label={labels[range]}
          className="px-2.5 data-[variant=outline]:h-[26px]"
          key={range}
          value={range}
        >
          {shortLabels[range]}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}
