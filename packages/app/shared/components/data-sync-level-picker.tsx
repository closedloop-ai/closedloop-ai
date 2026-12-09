"use client";

import {
  DATA_SYNC_LEVELS,
  type DataSyncLevel,
} from "@repo/api/src/types/data-sync-level";
import {
  RadioGroup,
  RadioGroupItem,
} from "@repo/design-system/components/ui/radio-group";
import { cn } from "@repo/design-system/lib/utils";
import { useId } from "react";
import { DATA_SYNC_LEVEL_COPY } from "../lib/data-sync-copy";
import { DataSyncLevelCard } from "./data-sync-level-card";

export function DataSyncLevelPicker<T extends DataSyncLevel>({
  levels,
  selected,
  onSelect,
  label,
  className,
  disabled,
}: {
  levels: readonly T[];
  selected: T | null;
  onSelect: (level: T) => void;
  label: string;
  className?: string;
  disabled?: boolean;
}) {
  const fieldPrefix = useId();

  return (
    <RadioGroup
      aria-label={label}
      className={cn("flex flex-col gap-2.5", className)}
      disabled={disabled}
      onValueChange={(value) => onSelect(value as T)}
      value={selected ?? ""}
    >
      {DATA_SYNC_LEVELS.filter((level) => levels.includes(level as T)).map(
        (level) => (
          <DataSyncLevelCard
            control={
              <RadioGroupItem
                aria-label={DATA_SYNC_LEVEL_COPY[level].title}
                className="mt-0.5"
                id={`${fieldPrefix}-${level}`}
                value={level}
              />
            }
            htmlFor={`${fieldPrefix}-${level}`}
            key={level}
            level={level}
            selected={selected === level}
          />
        )
      )}
    </RadioGroup>
  );
}
