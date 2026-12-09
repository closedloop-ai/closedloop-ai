"use client";

import {
  Area,
  AreaChart,
  CartesianGrid,
  Label,
  Line,
  ReferenceLine,
  XAxis,
  YAxis,
} from "recharts";
import {
  chartColor,
  CHART_OTHER_SERIES_COLOR,
  CHART_SERIES_COLOR_LIMIT,
  chartSeriesColor,
} from "./chart-colors";
import {
  type FoldablePointDatum,
  type FoldableSeriesDef,
  foldTimeSeriesToMaxSeries,
} from "./chart-series-fold";
import {
  type ChartConfig,
  ChartContainer,
  ChartLegend,
  ChartLegendContent,
  ChartTooltip,
  ChartTooltipContent,
  resolveTickFormatter,
  useChartLegendState,
} from "./chart";

export type TimeSeriesSeriesDef = FoldableSeriesDef;

export type TimeSeriesPointDatum = FoldablePointDatum;

export type TimeSeriesMarker = {
  date: string;
  label: string;
  description: string;
};

const DATE_PART_COUNT = 3;
const COMPARISON_KEY = "comparisonTrend";
const MARKER_LABEL_SEPARATOR = " · ";
const MARKER_DESCRIPTION_SEPARATOR = "; ";
const NUMBER_FORMATTER = new Intl.NumberFormat("en-US", {
  notation: "compact",
  maximumFractionDigits: 1,
});

export function TimeSeriesAreaChart({
  series,
  points,
  comparison,
  comparisonLabel,
  markers,
  emptyMessage = "No data",
  valueFormatter,
  allowDecimals = false,
  colorOffset = 0,
  maxSeries,
  otherSeriesLabel,
  resetKey,
}: {
  series: TimeSeriesSeriesDef[];
  points: TimeSeriesPointDatum[];
  comparison?: {
    series: TimeSeriesSeriesDef[];
    points: TimeSeriesPointDatum[];
  };
  comparisonLabel?: string;
  markers?: readonly TimeSeriesMarker[];
  emptyMessage?: string;
  valueFormatter?: (value: number) => string;
  allowDecimals?: boolean;
  colorOffset?: number;
  maxSeries?: number;
  otherSeriesLabel?: string;
  resetKey?: string;
}) {
  if (isEmptyTimeSeries(points, series)) {
    return <ChartEmpty message={emptyMessage} />;
  }

  const seriesCap =
    maxSeries === undefined
      ? undefined
      : Math.min(maxSeries, CHART_SERIES_COLOR_LIMIT);
  const folded = foldTimeSeriesToMaxSeries({
    maxSeries: seriesCap,
    otherSeriesLabel,
    points,
    series,
  });
  const drawnSeries = folded.series;
  const drawnPoints = folded.points;
  const capped = seriesCap !== undefined;

  const config: ChartConfig = Object.create(null);
  const colorByKey: Record<string, string> = Object.create(null);
  let paletteSlot = 0;
  for (const entry of drawnSeries) {
    const isAggregate = entry.key === folded.aggregateKey;
    const color = resolveSeriesColor(
      entry.key,
      capped ? paletteSlot : paletteSlot + colorOffset,
      capped,
      folded
    );
    if (!isAggregate) {
      paletteSlot += 1;
    }
    config[entry.key] = { label: entry.label, color };
    colorByKey[entry.key] = color;
  }
  const comparisonPoints =
    comparison && !isEmptyTimeSeries(comparison.points, comparison.series)
      ? buildComparisonValues(comparison)
      : new Map<string, number>();
  if (comparisonPoints.size > 0) {
    config[COMPARISON_KEY] = {
      label: comparisonLabel ?? "Comparison",
      color: "var(--foreground)",
    };
  }

  const rows = drawnPoints.map((point) => ({
    date: point.date,
    ...point.values,
    ...(comparisonPoints.has(point.date)
      ? { [COMPARISON_KEY]: comparisonPoints.get(point.date) }
      : {}),
  }));

  return (
    <ChartContainer
      className="h-full w-full"
      config={{ ...config }}
      resetKey={resetKey}
    >
      <TimeSeriesAreaChartPlot
        allowDecimals={allowDecimals}
        colorByKey={{ ...colorByKey }}
        comparisonPoints={comparisonPoints}
        markers={markers}
        points={drawnPoints}
        rows={rows}
        series={drawnSeries}
        valueFormatter={valueFormatter}
      />
    </ChartContainer>
  );
}

function TimeSeriesAreaChartPlot({
  series,
  rows,
  points,
  colorByKey,
  comparisonPoints,
  markers,
  valueFormatter,
  allowDecimals,
}: {
  series: TimeSeriesSeriesDef[];
  rows: Record<string, number | null | string | undefined>[];
  points: TimeSeriesPointDatum[];
  colorByKey: Record<string, string>;
  comparisonPoints: Map<string, number>;
  markers: readonly TimeSeriesMarker[] | undefined;
  valueFormatter: ((value: number) => string) | undefined;
  allowDecimals: boolean;
}) {
  const { isSeriesHidden } = useChartLegendState();
  const formatTick = resolveTickFormatter(valueFormatter, formatNumberTick);
  const multiSeries = series.length > 1;
  const drawnMarkers = resolveDrawableMarkers(markers, points);

  return (
    <AreaChart
      accessibilityLayer
      data={rows}
      margin={{ top: 8, right: 12, bottom: 4, left: 4 }}
    >
      <CartesianGrid strokeDasharray="3 3" vertical={false} />
      <XAxis
        axisLine={true}
        dataKey="date"
        minTickGap={32}
        tick={{ fontSize: 11 }}
        tickFormatter={formatDateTick}
        tickLine={false}
      />
      <YAxis
        allowDecimals={allowDecimals}
        axisLine={true}
        tick={{ fontSize: 11 }}
        tickFormatter={formatTick}
        tickLine={false}
        width={56}
      />
      <ChartTooltip
        content={<ChartTooltipContent valueFormatter={valueFormatter} />}
      />
      {series.map((entry) => (
        <Area
          dataKey={entry.key}
          fill={colorByKey[entry.key]}
          fillOpacity={0.2}
          hide={isSeriesHidden(entry.key)}
          key={entry.key}
          stackId={multiSeries ? "stack" : undefined}
          stroke={colorByKey[entry.key]}
          type="monotone"
        />
      ))}
      {comparisonPoints.size > 0 ? (
        <Line
          dataKey={COMPARISON_KEY}
          dot={false}
          hide={isSeriesHidden(COMPARISON_KEY)}
          stroke={`var(--color-${COMPARISON_KEY})`}
          strokeDasharray="4 4"
          strokeWidth={2}
          type="monotone"
        />
      ) : null}
      {drawnMarkers.map((marker) => (
        <ReferenceLine
          key={`${marker.date}:${marker.label}`}
          stroke="var(--muted-foreground)"
          strokeDasharray="3 3"
          x={marker.date}
        >
          <title>{marker.description}</title>
          <Label
            className="fill-muted-foreground"
            fontSize={11}
            position="insideTopRight"
            value={marker.label}
          />
        </ReferenceLine>
      ))}
      {multiSeries || comparisonPoints.size > 0 ? (
        <ChartLegend content={<ChartLegendContent />} />
      ) : null}
    </AreaChart>
  );
}

function ChartEmpty({ message }: { message: string }) {
  return (
    <div className="grid h-full min-h-24 place-items-center rounded-md border border-dashed bg-muted/20 p-4 text-center text-muted-foreground text-xs">
      {message}
    </div>
  );
}

function isEmptyTimeSeries(
  points: TimeSeriesPointDatum[],
  series: TimeSeriesSeriesDef[]
): boolean {
  return (
    points.length === 0 ||
    series.length === 0 ||
    points.every((point) =>
      series.every((entry) => (point.values[entry.key] ?? 0) === 0)
    )
  );
}

function buildComparisonValues({
  points,
  series,
}: {
  points: TimeSeriesPointDatum[];
  series: TimeSeriesSeriesDef[];
}): Map<string, number> {
  const values = new Map<string, number>();
  for (const point of points) {
    values.set(
      point.date,
      series.reduce((sum, entry) => sum + (point.values[entry.key] ?? 0), 0)
    );
  }
  return values;
}

function formatDateTick(value: string): string {
  const parts = value.split("-");
  return parts.length === DATE_PART_COUNT ? `${parts[1]}/${parts[2]}` : value;
}

function formatNumberTick(value: number | string): string {
  const numericValue = typeof value === "number" ? value : Number(value);
  return Number.isFinite(numericValue)
    ? NUMBER_FORMATTER.format(numericValue)
    : String(value);
}

function resolveDrawableMarkers(
  markers: readonly TimeSeriesMarker[] | undefined,
  points: TimeSeriesPointDatum[]
): TimeSeriesMarker[] {
  if (!markers || markers.length === 0) {
    return [];
  }
  const bucketDates = new Set(points.map((point) => point.date));
  const byDate = new Map<string, { labels: string[]; descriptions: string[] }>();
  const order: string[] = [];
  for (const marker of markers) {
    if (!bucketDates.has(marker.date)) {
      continue;
    }
    let group = byDate.get(marker.date);
    if (!group) {
      group = { labels: [], descriptions: [] };
      byDate.set(marker.date, group);
      order.push(marker.date);
    }
    if (!group.labels.includes(marker.label)) {
      group.labels.push(marker.label);
    }
    if (!group.descriptions.includes(marker.description)) {
      group.descriptions.push(marker.description);
    }
  }
  return order.map((date) => {
    const group = byDate.get(date) as { labels: string[]; descriptions: string[] };
    return {
      date,
      label: group.labels.join(MARKER_LABEL_SEPARATOR),
      description: group.descriptions.join(MARKER_DESCRIPTION_SEPARATOR),
    };
  });
}

function resolveSeriesColor(
  key: string,
  paletteIndex: number,
  capped: boolean,
  folded: { aggregateKey: string | undefined }
): string {
  if (key === folded.aggregateKey) {
    return CHART_OTHER_SERIES_COLOR;
  }
  return capped ? chartSeriesColor(paletteIndex) : chartColor(paletteIndex);
}
