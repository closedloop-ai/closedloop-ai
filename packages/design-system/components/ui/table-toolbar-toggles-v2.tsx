"use client";


import {
  ToggleGroup,
  ToggleGroupItem,
} from "@closedloop-ai/design-system/components/ui/toggle-group";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "./grid-table-v2-tooltip";

export type TableDateRangeOption = {
  value: string;
  label: string;
  shortLabel?: string;
};

export function TableDateRangeToggle({
  label = TABLE_DATE_RANGE_TOGGLE_DEFAULT_LABEL,
  onValueChange,
  options,
  value,
}: {
  label?: string;
  onValueChange: (value: string) => void;
  options: readonly TableDateRangeOption[];
  value: string;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <ToggleGroup
          aria-label={label}
          onValueChange={(next) => {
            if (next) {
              onValueChange(next);
            }
          }}
          type="single"
          value={value}
          variant="outline"
        >
          {options.map((option) => (
            <ToggleGroupItem
              aria-label={option.label}
              className="px-2.5 data-[variant=outline]:h-[26px]"
              key={option.value}
              value={option.value}
            >
              {option.shortLabel ?? option.value}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

export const TABLE_DATE_RANGE_TOGGLE_DEFAULT_LABEL = "Filter by date range" as const;
