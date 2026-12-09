"use client";

import { formatCost } from "@repo/app/shared/lib/format-utils";
import { Button } from "@repo/design-system/components/ui/button";
import { cn } from "@repo/design-system/lib/utils";
import { knownCostCents, type ReportActivity } from "./report-model";

export function phaseCostSegments(rows: ReportActivity[], phases: string[]) {
  return phases
    .map((phase, index) => ({
      key: phase,
      label: phase,
      value: rows
        .filter((row) => row.phase === phase)
        .reduce((sum, row) => sum + knownCostCents(row), 0),
      colorClassName: phaseColors[index] ?? "bg-muted-foreground",
    }))
    .map((segment) => ({
      ...segment,
      formattedValue: formatCost(segment.value / 100),
    }));
}

export function ReportPhaseLegend({
  phases,
  onSelect,
}: {
  phases: string[];
  onSelect: (phase: string) => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <span className="text-muted-foreground text-xs">Activity phases</span>
      {phases.map((phase, index) => (
        <Button
          className="gap-2 px-1"
          key={phase}
          onClick={() => onSelect(phase)}
          size="sm"
          variant="ghost"
        >
          <span
            aria-hidden
            className={cn(
              "size-2 shrink-0 rounded-sm",
              phaseColors[index] ?? "bg-muted-foreground"
            )}
          />
          {phase}
        </Button>
      ))}
    </div>
  );
}

const phaseColors = [
  "bg-chart-1",
  "bg-chart-2",
  "bg-chart-3",
  "bg-chart-4",
  "bg-chart-5",
  "bg-chart-6",
  "bg-chart-7",
  "bg-chart-8",
];
