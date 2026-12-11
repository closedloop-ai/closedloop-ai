"use client";

import { useId } from "react";
import {
  ToggleGroup,
  ToggleGroupItem,
} from "./toggle-group";

export type AnalyticsRangeToggleOption = {
  label: string;
  value: string;
};

export type AnalyticsRangeToggleProps = {
  label?: string;
  options: AnalyticsRangeToggleOption[];
  value: string;
  onValueChange?: (value: string) => void;
  className?: string;
};

export function AnalyticsRangeToggle({
  label = "Range",
  options,
  value,
  onValueChange,
  className,
}: Readonly<AnalyticsRangeToggleProps>) {
  const labelId = useId();
  return (
    <div className={className ?? "flex items-center gap-2"}>
      <span
        className="mr-2 font-medium text-muted-foreground text-xs uppercase tracking-wider"
        id={labelId}
      >
        {label}
      </span>
      <ToggleGroup
        aria-labelledby={labelId}
        onValueChange={(nextValue) => {
          if (nextValue) {
            onValueChange?.(nextValue);
          }
        }}
        size="sm"
        type="single"
        value={value}
        variant="outline"
      >
        {options.map((option) => (
          <ToggleGroupItem key={option.value} value={option.value}>
            {option.label}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    </div>
  );
}
