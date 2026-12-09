"use client";

import type { TimeSeries } from "@repo/api/src/types/insights";
import { Skeleton } from "@repo/design-system/components/ui/skeleton";
import { TimeSeriesAreaChart } from "@repo/design-system/components/ui/time-series-area-chart";
import { useMemo, useState } from "react";
import { useChartMaxSeries } from "../../../shared/lib/use-chart-max-series";
import { SectionHeader } from "./section-header";
import {
  groupByProvider,
  UsageGraphControls,
  UsageGrouping,
  UsageMetric,
  usageMetricPresentation,
  usageOtherSeriesLabel,
} from "./usage-graph-toggles";

const METRIC_COPY: Record<
  UsageMetric,
  {
    title: string;
    description: string;
    emptyMessage: string;
    unavailableMessage?: string;
  }
> = {
  [UsageMetric.Cost]: {
    title: "Model cost over time",
    description: "Daily estimated cost by model, including subscription usage",
    emptyMessage: "No model cost in range yet",
  },
  [UsageMetric.Tokens]: {
    title: "Model usage over time",
    description: "Daily token usage by model",
    emptyMessage: "No model usage in range yet",
    unavailableMessage: "Token usage wasn't recorded for this range",
  },
};

const EMPTY_SERIES: TimeSeries = { series: [], points: [] };

export function ModelUsageChart({
  series,
  tokenSeries,
}: {
  series: TimeSeries | undefined;
  tokenSeries?: TimeSeries | undefined;
}) {
  const [metric, setMetric] = useState<UsageMetric>(UsageMetric.Cost);
  const [grouping, setGrouping] = useState<UsageGrouping>(UsageGrouping.Model);
  const presentation = usageMetricPresentation(metric);
  const maxSeries = useChartMaxSeries();
  const copy = METRIC_COPY[metric];
  const activeSeries = metric === UsageMetric.Tokens ? tokenSeries : series;

  const isLoading = !(activeSeries || series);
  const isUnavailable = !activeSeries && Boolean(series);

  const chart = useMemo(() => {
    const source = activeSeries ?? (isUnavailable ? EMPTY_SERIES : undefined);
    if (!source) {
      return undefined;
    }
    return grouping === UsageGrouping.Provider
      ? groupByProvider(source)
      : source;
  }, [activeSeries, grouping, isUnavailable]);

  return (
    <div className="flex h-full flex-col">
      <SectionHeader description={copy.description} title={copy.title} />
      <UsageGraphControls
        grouping={grouping}
        metric={metric}
        onGroupingChange={setGrouping}
        onMetricChange={setMetric}
      />
      <div className="min-h-0 flex-1">
        {isLoading || !chart ? (
          <Skeleton className="h-full w-full" />
        ) : (
          <TimeSeriesAreaChart
            allowDecimals={presentation.allowDecimals}
            emptyMessage={
              isUnavailable
                ? (copy.unavailableMessage ?? copy.emptyMessage)
                : copy.emptyMessage
            }
            key={`${metric}-${grouping}-${isUnavailable ? "na" : "ok"}`}
            maxSeries={maxSeries}
            otherSeriesLabel={usageOtherSeriesLabel(grouping)}
            points={chart.points}
            series={chart.series}
            valueFormatter={presentation.formatValue}
          />
        )}
      </div>
    </div>
  );
}
