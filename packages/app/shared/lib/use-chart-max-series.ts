"use client";

import { CHART_SERIES_COLOR_LIMIT } from "@repo/design-system/components/ui/chart-colors";

export function useChartMaxSeries(): number | undefined {
  return CHART_SERIES_COLOR_LIMIT;
}
