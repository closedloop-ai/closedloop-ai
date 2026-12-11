"use client";

import type {
  AgentsInsightsResponse,
  CategoryBucket,
  DeliveryInsightsResponse,
  KpiStat,
  TimeSeries,
  UtilizationInsightsResponse,
} from "@repo/api/src/types/insights";
import { InsightsSection } from "@repo/api/src/types/insights";
import {
  CategoryBarChart,
  type CategoryDatum,
} from "@repo/design-system/components/ui/category-bar-chart";
import { DonutChart } from "@repo/design-system/components/ui/donut-chart";
import { ActivityHeatmap } from "@repo/design-system/components/ui/primitives/activity-heatmap";
import { Skeleton } from "@repo/design-system/components/ui/skeleton";
import { TimeSeriesAreaChart } from "@repo/design-system/components/ui/time-series-area-chart";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import { useFeatureFlagEnabled } from "../../shared/feature-flags/use-feature-flag-enabled";
import { useChartMaxSeries } from "../../shared/lib/use-chart-max-series";
import { categoryPopulation } from "../lib/category-population";
import { metricAllowsFractions, metricValueFormatter } from "../lib/format";
import {
  type TileDescriptor,
  TileGrouping,
  TileKind,
} from "../lib/tile-catalog";
import {
  UsageGrouping,
  usageOtherSeriesLabel,
} from "./overview/usage-graph-toggles";
import { ReviewerTable } from "./reviewer-table";

export type InsightsSectionData = {
  [InsightsSection.Delivery]?: DeliveryInsightsResponse;
  [InsightsSection.Utilization]?: UtilizationInsightsResponse;
  [InsightsSection.Agents]?: AgentsInsightsResponse;
};

const LOCAL_DATA_UNAVAILABLE = "No data yet";

const GENERIC_OTHER_SERIES_LABEL = "Other series";

const DONUT_OTHER_SERIES_LABEL: Record<TileGrouping, string> = {
  [TileGrouping.Tool]: "Other tools",
  [TileGrouping.EventType]: "Other event types",
};

const DONUT_OTHER_SERIES_LABEL_BY_GROUPING: ReadonlyMap<string, string> =
  new Map(Object.entries(DONUT_OTHER_SERIES_LABEL));

function tileOtherSeriesLabel(tile: TileDescriptor): string {
  const groupByKey = tile.groupBy?.key;
  if (groupByKey === UsageGrouping.Model) {
    return usageOtherSeriesLabel(UsageGrouping.Model);
  }
  if (groupByKey === UsageGrouping.Provider) {
    return usageOtherSeriesLabel(UsageGrouping.Provider);
  }
  if (groupByKey !== undefined) {
    const donutLabel = DONUT_OTHER_SERIES_LABEL_BY_GROUPING.get(groupByKey);
    if (donutLabel !== undefined) {
      return donutLabel;
    }
  }
  return GENERIC_OTHER_SERIES_LABEL;
}

export function selectKpi(
  tile: TileDescriptor,
  sections: InsightsSectionData
): KpiStat | undefined {
  const response = sections[tile.section];
  return response?.kpis.find((entry) => entry.key === tile.dataKey);
}

export function InsightsChartContent({
  tile,
  sections,
  comparisonSections,
  comparisonLabel,
}: {
  tile: TileDescriptor;
  sections: InsightsSectionData;
  comparisonSections?: InsightsSectionData;
  comparisonLabel?: string;
}): ReactNode {
  if (tile.section === InsightsSection.Delivery) {
    const response = sections[InsightsSection.Delivery];
    return response ? (
      renderDelivery(
        tile,
        response,
        comparisonSections?.[InsightsSection.Delivery],
        comparisonLabel
      )
    ) : (
      <Skeleton className="h-full w-full" />
    );
  }
  if (tile.section === InsightsSection.Utilization) {
    const response = sections[InsightsSection.Utilization];
    return response ? (
      renderUtilization(
        tile,
        response,
        comparisonSections?.[InsightsSection.Utilization],
        comparisonLabel
      )
    ) : (
      <Skeleton className="h-full w-full" />
    );
  }
  const response = sections[InsightsSection.Agents];
  return response ? (
    renderAgents(
      tile,
      response,
      comparisonSections?.[InsightsSection.Agents],
      comparisonLabel
    )
  ) : (
    <Skeleton className="h-full w-full" />
  );
}

function renderDelivery(
  tile: TileDescriptor,
  response: DeliveryInsightsResponse,
  comparison: DeliveryInsightsResponse | undefined,
  comparisonLabel: string | undefined
): ReactNode {
  if (tile.kind === TileKind.TimeSeries) {
    return renderTimeSeries(
      getDeliveryTimeSeries(tile.dataKey, response),
      comparison ? getDeliveryTimeSeries(tile.dataKey, comparison) : undefined,
      comparisonLabel,
      metricValueFormatter(tile.metricKey),
      metricAllowsFractions(tile.metricKey),
      tileOtherSeriesLabel(tile)
    );
  }
  if (tile.kind === TileKind.TimeSeriesBar) {
    return renderTimeSeriesBar(
      getDeliveryTimeSeries(tile.dataKey, response),
      tile.id,
      metricValueFormatter(tile.metricKey),
      metricAllowsFractions(tile.metricKey)
    );
  }
  if (tile.kind === TileKind.Heatmap) {
    const chart = getDeliveryTimeSeries(tile.dataKey, response);
    return renderHeatmap(
      chart,
      metricValueFormatter(tile.metricKey),
      tile.title
    );
  }

  const categoryData = getDeliveryCategory(tile.dataKey, response.charts);
  if (tile.dataKey === "prByRepo" && tile.kind === TileKind.CategoryBar) {
    return <DeliveryRepoSegmentChart data={categoryData} tile={tile} />;
  }
  return renderCategory(tile, categoryData);
}

function renderUtilization(
  tile: TileDescriptor,
  response: UtilizationInsightsResponse,
  comparison: UtilizationInsightsResponse | undefined,
  comparisonLabel: string | undefined
): ReactNode {
  if (tile.kind === TileKind.TimeSeries) {
    return renderTimeSeries(
      getUtilizationTimeSeries(tile.dataKey, response),
      comparison
        ? getUtilizationTimeSeries(tile.dataKey, comparison)
        : undefined,
      comparisonLabel,
      metricValueFormatter(tile.metricKey),
      metricAllowsFractions(tile.metricKey),
      tileOtherSeriesLabel(tile)
    );
  }
  if (tile.kind === TileKind.TimeSeriesBar) {
    return renderTimeSeriesBar(
      getUtilizationTimeSeries(tile.dataKey, response),
      tile.id,
      metricValueFormatter(tile.metricKey),
      metricAllowsFractions(tile.metricKey)
    );
  }
  if (tile.kind === TileKind.Heatmap) {
    const chart = getUtilizationTimeSeries(tile.dataKey, response);
    return renderHeatmap(
      chart,
      metricValueFormatter(tile.metricKey),
      tile.title
    );
  }
  if (tile.kind === TileKind.ReviewerTable) {
    return response.charts.reviewerLoad ? (
      <ReviewerTable rows={response.charts.reviewerLoad} />
    ) : (
      <ChartEmpty message={LOCAL_DATA_UNAVAILABLE} />
    );
  }

  return renderCategory(
    tile,
    getUtilizationCategory(tile.dataKey, response.charts)
  );
}

function renderAgents(
  tile: TileDescriptor,
  response: AgentsInsightsResponse,
  comparison: AgentsInsightsResponse | undefined,
  comparisonLabel: string | undefined
): ReactNode {
  if (tile.kind === TileKind.TimeSeries) {
    return renderTimeSeries(
      getAgentsTimeSeries(tile.dataKey, response),
      comparison ? getAgentsTimeSeries(tile.dataKey, comparison) : undefined,
      comparisonLabel,
      metricValueFormatter(tile.metricKey),
      metricAllowsFractions(tile.metricKey),
      tileOtherSeriesLabel(tile)
    );
  }
  if (tile.kind === TileKind.TimeSeriesBar) {
    return renderTimeSeriesBar(
      getAgentsTimeSeries(tile.dataKey, response),
      tile.id,
      metricValueFormatter(tile.metricKey),
      metricAllowsFractions(tile.metricKey)
    );
  }
  if (tile.kind === TileKind.Heatmap) {
    const chart = getAgentsTimeSeries(tile.dataKey, response);
    return renderHeatmap(
      chart,
      metricValueFormatter(tile.metricKey),
      tile.title
    );
  }

  return renderCategory(tile, getAgentsCategory(tile.dataKey, response.charts));
}

function renderTimeSeries(
  chart: TimeSeries | undefined,
  comparison: TimeSeries | undefined,
  comparisonLabel: string | undefined,
  valueFormatter: (value: number) => string,
  allowDecimals: boolean,
  otherSeriesLabel: string
): ReactNode {
  return chart && hasTimeSeriesData(chart) ? (
    <GatedTimeSeriesAreaChart
      allowDecimals={allowDecimals}
      chart={chart}
      comparison={comparison}
      comparisonLabel={comparisonLabel}
      otherSeriesLabel={otherSeriesLabel}
      valueFormatter={valueFormatter}
    />
  ) : (
    <ChartEmpty message={LOCAL_DATA_UNAVAILABLE} />
  );
}

function GatedTimeSeriesAreaChart({
  chart,
  comparison,
  comparisonLabel,
  valueFormatter,
  allowDecimals,
  otherSeriesLabel,
}: {
  chart: TimeSeries;
  comparison: TimeSeries | undefined;
  comparisonLabel: string | undefined;
  valueFormatter: (value: number) => string;
  allowDecimals: boolean;
  otherSeriesLabel: string;
}): ReactNode {
  const maxSeries = useChartMaxSeries();
  return (
    <TimeSeriesAreaChart
      allowDecimals={allowDecimals}
      comparison={comparison}
      comparisonLabel={comparisonLabel}
      maxSeries={maxSeries}
      otherSeriesLabel={otherSeriesLabel}
      points={chart.points}
      series={chart.series}
      valueFormatter={valueFormatter}
    />
  );
}

function renderTimeSeriesBar(
  chart: TimeSeries | undefined,
  trackerScopeBaseKey: string,
  valueFormatter: (value: number) => string,
  allowDecimals: boolean
): ReactNode {
  return chart && hasTimeSeriesData(chart) ? (
    <TrackedTimeSeriesBarChart
      allowDecimals={allowDecimals}
      chart={chart}
      trackerScopeBaseKey={trackerScopeBaseKey}
      valueFormatter={valueFormatter}
    />
  ) : (
    <ChartEmpty message={LOCAL_DATA_UNAVAILABLE} />
  );
}

type SelectedBucket = {
  bucketKey: string;
  scopeKey: string;
};

function TrackedTimeSeriesBarChart({
  chart,
  trackerScopeBaseKey,
  valueFormatter,
  allowDecimals,
}: {
  chart: TimeSeries;
  trackerScopeBaseKey: string;
  valueFormatter: (value: number) => string;
  allowDecimals: boolean;
}) {
  const [selectedBucket, setSelectedBucket] = useState<SelectedBucket | null>(
    null
  );
  const buckets = useMemo(() => timeSeriesToBuckets(chart), [chart]);
  const trackerScopeKey = useMemo(
    () => buildTimeSeriesTrackerScopeKey(trackerScopeBaseKey, chart),
    [chart, trackerScopeBaseKey]
  );
  const bucketKeys = useMemo(
    () => new Set(buckets.map((bucket) => bucket.key)),
    [buckets]
  );
  const selectedKey =
    selectedBucket?.scopeKey === trackerScopeKey &&
    bucketKeys.has(selectedBucket.bucketKey)
      ? selectedBucket.bucketKey
      : null;

  useEffect(() => {
    if (
      selectedBucket &&
      (selectedBucket.scopeKey !== trackerScopeKey ||
        !bucketKeys.has(selectedBucket.bucketKey))
    ) {
      setSelectedBucket(null);
    }
  }, [bucketKeys, selectedBucket, trackerScopeKey]);

  return (
    <CategoryBarChart
      allowDecimals={allowDecimals}
      data={buckets}
      onDatumClick={(datum: CategoryDatum) =>
        setSelectedBucket({
          bucketKey: datum.key,
          scopeKey: trackerScopeKey,
        })
      }
      selectedKey={selectedKey}
      valueFormatter={valueFormatter}
    />
  );
}

function renderHeatmap(
  chart: TimeSeries | undefined,
  valueFormatter: (value: number) => string,
  label: string
): ReactNode {
  if (!(chart && hasTimeSeriesData(chart))) {
    return <ChartEmpty message={LOCAL_DATA_UNAVAILABLE} />;
  }
  return (
    <HeatmapChart chart={chart} label={label} valueFormatter={valueFormatter} />
  );
}

function HeatmapChart({
  chart,
  valueFormatter,
  label,
}: {
  chart: TimeSeries;
  valueFormatter: (value: number) => string;
  label: string;
}) {
  const weeks = useMemo(() => timeSeriesToHeatmapWeeks(chart), [chart]);
  return (
    <ActivityHeatmap
      label={label}
      valueFormatter={valueFormatter}
      weeks={weeks}
    />
  );
}

function renderCategory(
  tile: TileDescriptor,
  data: CategoryBucket[] | undefined
): ReactNode {
  if (!data?.some((bucket) => bucket.value > 0)) {
    const measuredZero =
      tile.zeroStateMessage !== undefined &&
      data !== undefined &&
      data.length > 0;
    return (
      <ChartEmpty
        message={
          measuredZero
            ? (tile.zeroStateMessage ?? LOCAL_DATA_UNAVAILABLE)
            : LOCAL_DATA_UNAVAILABLE
        }
      />
    );
  }
  const valueFormatter = metricValueFormatter(tile.metricKey);
  const population = categoryPopulation(data);
  return tile.kind === TileKind.Donut ? (
    <DonutChart
      colorByKey={tile.colorByKey}
      data={data}
      omittedCount={
        population ? population.categories - data.length : undefined
      }
      otherSeriesLabel={tileOtherSeriesLabel(tile)}
      showSharePercent={tile.showSharePercent}
      textureByKey={tile.textureByKey}
      textureMarkColorByKey={tile.textureMarkColorByKey}
      total={population?.total}
      valueFormatter={valueFormatter}
    />
  ) : (
    <CategoryBarChart
      allowDecimals={metricAllowsFractions(tile.metricKey)}
      colorByKey={tile.colorByKey}
      data={data}
      horizontal={tile.horizontal}
      showValueLabels={tile.showValueLabels}
      valueFormatter={valueFormatter}
    />
  );
}

export const DELIVERY_SEGMENT_FEATURE_FLAG_KEY = "emergent";

const PERCENT_SCALE = 100;

function DeliveryRepoSegmentChart({
  tile,
  data,
}: {
  tile: TileDescriptor;
  data: CategoryBucket[] | undefined;
}) {
  const segmentEnabled = useFeatureFlagEnabled(
    DELIVERY_SEGMENT_FEATURE_FLAG_KEY
  );
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const bucketKeys = useMemo(
    () => new Set((data ?? []).map((bucket) => bucket.key)),
    [data]
  );

  useEffect(() => {
    if (selectedKey !== null && !bucketKeys.has(selectedKey)) {
      setSelectedKey(null);
    }
  }, [bucketKeys, selectedKey]);

  const hasData = data?.some((bucket) => bucket.value > 0) ?? false;
  if (!(segmentEnabled && hasData)) {
    return renderCategory(tile, data);
  }

  const buckets = data ?? [];
  const selected =
    selectedKey === null
      ? undefined
      : buckets.find((bucket) => bucket.key === selectedKey);

  return (
    <div className="flex h-full min-h-0 flex-col gap-2">
      <div className="min-h-0 flex-1">
        <CategoryBarChart
          allowDecimals={metricAllowsFractions(tile.metricKey)}
          data={buckets}
          horizontal={tile.horizontal}
          onDatumClick={(datum: CategoryDatum) =>
            setSelectedKey((current) =>
              current === datum.key ? null : datum.key
            )
          }
          selectedKey={selected ? selected.key : null}
          showValueLabels={tile.showValueLabels}
          valueFormatter={metricValueFormatter(tile.metricKey)}
        />
      </div>
      <RepoSegmentSummary
        buckets={buckets}
        metricKey={tile.metricKey}
        selected={selected}
      />
    </div>
  );
}

function RepoSegmentSummary({
  buckets,
  selected,
  metricKey,
}: {
  buckets: CategoryBucket[];
  selected: CategoryBucket | undefined;
  metricKey: string;
}) {
  if (!selected) {
    return (
      <div className="text-muted-foreground text-xs">
        Select a repository to drill into its delivery segment.
      </div>
    );
  }
  const formatValue = metricValueFormatter(metricKey);
  const total = buckets.reduce((sum, bucket) => sum + bucket.value, 0);
  const share =
    total > 0 ? Math.round((selected.value / total) * PERCENT_SCALE) : 0;
  const rank =
    buckets.filter((bucket) => bucket.value > selected.value).length + 1;
  return (
    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-xs">
      <span className="font-medium text-foreground">{selected.label}</span>
      <span className="text-muted-foreground">
        {`${formatValue(selected.value)} · ${share}% of total · #${rank} of ${buckets.length}`}
      </span>
    </div>
  );
}

function getDeliveryTimeSeries(
  key: string,
  response: DeliveryInsightsResponse
): TimeSeries | undefined {
  switch (key) {
    case "prTrend":
      return response.charts.prTrend;
    case "klocTrend":
      return response.charts.klocTrend;
    case "locTrend":
      return response.charts.locTrend;
    default:
      return undefined;
  }
}

function getUtilizationTimeSeries(
  key: string,
  response: UtilizationInsightsResponse
): TimeSeries | undefined {
  switch (key) {
    case "eventActivity":
      return response.charts.eventActivity;
    case "eventVolume":
      return response.charts.eventVolume;
    default:
      return undefined;
  }
}

function getAgentsTimeSeries(
  key: string,
  response: AgentsInsightsResponse
): TimeSeries | undefined {
  switch (key) {
    case "modelUsageOverTime":
      return response.charts.modelUsageOverTime;
    case "toolRunsOverTime":
      return response.charts.toolRunsOverTime;
    default:
      return undefined;
  }
}

function getDeliveryCategory(
  key: string,
  charts: DeliveryInsightsResponse["charts"]
): CategoryBucket[] | undefined {
  switch (key) {
    case "prByRepo":
      return charts.prByRepo;
    case "meanTimeToMerge":
      return charts.meanTimeToMerge;
    case "prByState":
      return charts.prByState;
    case "checkStatus":
      return charts.checkStatus;
    case "branchLifespan":
      return charts.branchLifespan;
    case "branchesWithoutPr":
      return charts.branchesWithoutPr;
    default:
      return undefined;
  }
}

function getUtilizationCategory(
  key: string,
  charts: UtilizationInsightsResponse["charts"]
): CategoryBucket[] | undefined {
  switch (key) {
    case "eventsByType":
      return charts.eventsByType;
    case "userBreakdown":
      return charts.userBreakdown;
    case "reviewQueue":
      return charts.reviewQueue;
    default:
      return undefined;
  }
}

function getAgentsCategory(
  key: string,
  charts: AgentsInsightsResponse["charts"]
): CategoryBucket[] | undefined {
  switch (key) {
    case "modelBreakdown":
      return charts.modelBreakdown;
    case "tokenDistribution":
      return charts.tokenDistribution;
    case "toolUsage":
      return charts.toolUsage;
    case "agentsByStatus":
      return charts.agentsByStatus;
    case "agentsByType":
      return charts.agentsByType;
    case "spendByOutcome":
      return charts.spendByOutcome;
    default:
      return undefined;
  }
}

function timeSeriesToBuckets(chart: TimeSeries): CategoryBucket[] {
  return chart.points.map((point) => ({
    key: point.date,
    label: formatDateLabel(point.date),
    value: chart.series.reduce(
      (sum, series) => sum + (point.values[series.key] ?? 0),
      0
    ),
  }));
}

function buildTimeSeriesTrackerScopeKey(
  baseKey: string,
  chart: TimeSeries
): string {
  return JSON.stringify({
    baseKey,
    points: chart.points.map((point) => ({
      date: point.date,
      values: chart.series.map((series) => point.values[series.key] ?? 0),
    })),
    series: chart.series.map((series) => series.key),
  });
}

function timeSeriesToHeatmapWeeks(
  chart: TimeSeries
): Array<Array<{ date: string; count: number }>> {
  const counts = new Map(
    chart.points.map((point) => [
      point.date,
      chart.series.reduce(
        (sum, series) => sum + (point.values[series.key] ?? 0),
        0
      ),
    ])
  );
  const dates = chart.points
    .map((point) => point.date)
    .sort((a, b) => a.localeCompare(b));
  const firstDate = dates[0];
  const lastDate = dates.at(-1);
  if (!(firstDate && lastDate)) {
    return [];
  }

  const cursor = new Date(`${firstDate}T12:00:00Z`);
  cursor.setUTCDate(cursor.getUTCDate() - cursor.getUTCDay());
  const end = new Date(`${lastDate}T12:00:00Z`);
  end.setUTCDate(end.getUTCDate() + (6 - end.getUTCDay()));

  const weeks: Array<Array<{ date: string; count: number }>> = [];
  let week: Array<{ date: string; count: number }> = [];
  while (cursor <= end) {
    const date = cursor.toISOString().slice(0, 10);
    week.push({ date, count: counts.get(date) ?? 0 });
    if (week.length === 7) {
      weeks.push(week);
      week = [];
    }
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return weeks;
}

function hasTimeSeriesData(chart: TimeSeries): boolean {
  return chart.points.some((point) =>
    chart.series.some((series) => (point.values[series.key] ?? 0) > 0)
  );
}

function formatDateLabel(date: string): string {
  const parts = date.split("-");
  return parts.length === 3 ? `${parts[1]}/${parts[2]}` : date;
}

function ChartEmpty({ message }: { message: string }) {
  return (
    <div className="grid h-full min-h-24 place-items-center text-muted-foreground text-xs">
      {message}
    </div>
  );
}
