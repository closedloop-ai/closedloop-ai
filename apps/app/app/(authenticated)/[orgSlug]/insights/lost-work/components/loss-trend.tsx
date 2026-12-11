"use client";

import {
  LOSS_CLASS_LABELS,
  LOSS_CLASS_ORDER,
  type LostWorkTrendPoint,
} from "@repo/api/src/types/session-analytics";
import { Section } from "@repo/design-system/components/ui/layout/section";
import { Skeleton } from "@repo/design-system/components/ui/skeleton";
import { TimeSeriesAreaChart } from "@repo/design-system/components/ui/time-series-area-chart";
import { WidgetUnavailable } from "@/lib/analytics/unavailable";

export const TREND_UNAVAILABLE_REASON =
  "The daily rollup did not load for this range, so the trend is unavailable rather than flat.";

const CHART_HEIGHT_CLASS = "h-72";

type LossTrendProps = {
  readonly loading: boolean;
  readonly trend: readonly LostWorkTrendPoint[] | null;
};

export function LossTrend({ loading, trend }: LossTrendProps) {
  return (
    <Section
      description="Hours in sessions that yielded no artifact, by what caused the loss."
      title="Lost wall-clock over time"
    >
      <TrendBody loading={loading} trend={trend} />
    </Section>
  );
}

function TrendBody({ loading, trend }: LossTrendProps) {
  if (loading) {
    return <Skeleton className={`${CHART_HEIGHT_CLASS} w-full rounded-md`} />;
  }
  if (!trend) {
    return <WidgetUnavailable reason={TREND_UNAVAILABLE_REASON} />;
  }
  return (
    <div className={CHART_HEIGHT_CLASS}>
      <TimeSeriesAreaChart
        allowDecimals
        emptyMessage="No sessions in this range."
        points={trend.map((point) => ({
          date: point.date,
          values: { ...point.values },
        }))}
        series={LOSS_CLASS_ORDER.map((lossClass) => ({
          key: lossClass,
          label: LOSS_CLASS_LABELS[lossClass],
        }))}
        valueFormatter={formatHoursTick}
      />
    </div>
  );
}

const TICK_FORMATTER = new Intl.NumberFormat("en-US", {
  maximumFractionDigits: 1,
});

function formatHoursTick(value: number): string {
  return `${TICK_FORMATTER.format(value)} h`;
}
