"use client";

import type { ContributionDay } from "@repo/api/src/types/user";
import { ActivityHeatmap } from "@repo/design-system/components/ui/primitives/activity-heatmap";
import type { AnalyticsHeatmapWeek } from "@repo/design-system/components/ui/types";
import { useMemo } from "react";

type ContributionHeatmapProps = {
  data: ContributionDay[];
};

const CONTRIBUTION_ACCENT_VAR = "--success";
const HEATMAP_LABEL = "Contributions by day";

function formatContributions(count: number): string {
  return `${count.toLocaleString()} contribution${count === 1 ? "" : "s"}`;
}

function groupIntoWeeks(data: ContributionDay[]): AnalyticsHeatmapWeek[] {
  const weeks: AnalyticsHeatmapWeek[] = [];
  let current: AnalyticsHeatmapWeek = [];

  for (const day of data) {
    const dayOfWeek = new Date(`${day.date}T12:00:00Z`).getUTCDay();
    if (dayOfWeek === 0 && current.length > 0) {
      weeks.push(current);
      current = [];
    }
    current.push({ date: day.date, count: day.count });
  }
  if (current.length > 0) {
    weeks.push(current);
  }
  return weeks;
}

export function ContributionHeatmap({ data }: ContributionHeatmapProps) {
  const weeks = useMemo(() => groupIntoWeeks(data), [data]);
  const hasContributions = useMemo(
    () => data.some((day) => day.count > 0),
    [data]
  );

  if (!hasContributions) {
    return (
      <p className="text-muted-foreground text-sm">No contributions yet</p>
    );
  }

  return (
    <div className="overflow-x-auto">
      <ActivityHeatmap
        accentVar={CONTRIBUTION_ACCENT_VAR}
        label={HEATMAP_LABEL}
        valueFormatter={formatContributions}
        weeks={weeks}
      />
    </div>
  );
}
