"use client";

import { useMemo } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  LabelList,
  ReferenceLine,
  XAxis,
  YAxis,
} from "recharts";
import { chartColor } from "./chart-colors";
import {
  type ChartConfig,
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  resolveTickFormatter,
} from "./chart";

export type CategoryDatum = {
  key: string;
  label: string;
  value: number;
};

const CHART_CONFIG: ChartConfig = {
  value: { label: "Count", color: "var(--chart-1)" },
};
const NUMBER_FORMATTER = new Intl.NumberFormat("en-US");

export function CategoryBarChart({
  data,
  horizontal = false,
  emptyMessage = "No data",
  valueFormatter,
  allowDecimals = false,
  showValueLabels = false,
  selectedKey,
  onDatumClick,
  colorByKey,
}: {
  data: CategoryDatum[];
  horizontal?: boolean;
  emptyMessage?: string;
  valueFormatter?: (value: number) => string;
  allowDecimals?: boolean;
  showValueLabels?: boolean;
  selectedKey?: string | null;
  onDatumClick?: (datum: CategoryDatum) => void;
  colorByKey?: Readonly<Record<string, string>>;
}) {
  const colored = useMemo(
    () =>
      data.map((datum, index) => ({
        ...datum,
        fill: colorByKey?.[datum.key] ?? chartColor(index),
      })),
    [data, colorByKey]
  );

  if (data.length === 0 || data.every((datum) => datum.value === 0)) {
    return <ChartEmpty message={emptyMessage} />;
  }
  const formatTick = resolveTickFormatter(valueFormatter, formatNumberTick);
  const labelByKey = new Map(data.map((datum) => [datum.key, datum.label]));
  const selectedDatum = selectedKey
    ? data.find((datum) => datum.key === selectedKey)
    : undefined;
  const handleChartClick = onDatumClick
    ? (event: unknown) => {
        const datum = resolveClickedDatum(event, data);
        if (datum) {
          onDatumClick(datum);
        }
      }
    : undefined;

  return (
    <ChartContainer className="h-full w-full" config={CHART_CONFIG}>
      <BarChart
        accessibilityLayer
        data={colored}
        layout={horizontal ? "vertical" : "horizontal"}
        margin={{
          top: 8,
          right: 12,
          bottom: 4,
          left: 4,
          ...valueLabelMargin(showValueLabels, horizontal),
        }}
        onClick={handleChartClick}
      >
        <CartesianGrid
          horizontal={!horizontal}
          strokeDasharray="3 3"
          vertical={horizontal}
        />
        {horizontal ? (
          <>
            <XAxis hide tickFormatter={formatTick} type="number" />
            <YAxis
              axisLine={true}
              dataKey="key"
              interval={0}
              tick={{ fontSize: 11 }}
              tickFormatter={(key) => labelByKey.get(String(key)) ?? String(key)}
              tickLine={false}
              type="category"
              width={110}
            />
          </>
        ) : (
          <>
            <XAxis
              axisLine={true}
              dataKey="key"
              interval={0}
              tick={{ fontSize: 11 }}
              tickFormatter={(key) => labelByKey.get(String(key)) ?? String(key)}
              tickLine={false}
              type="category"
            />
            <YAxis
              allowDecimals={allowDecimals}
              axisLine={true}
              tick={{ fontSize: 11 }}
              tickFormatter={formatTick}
              tickLine={false}
              type="number"
            />
          </>
        )}
        <ChartTooltip
          content={
            <ChartTooltipContent hideLabel valueFormatter={valueFormatter} />
          }
        />
        {selectedDatum ? (
          <ReferenceLine
            stroke="var(--foreground)"
            strokeDasharray="4 3"
            strokeWidth={2}
            x={horizontal ? undefined : selectedDatum.key}
            y={horizontal ? selectedDatum.key : undefined}
          />
        ) : null}
        <Bar dataKey="value" radius={horizontal ? [0, 4, 4, 0] : [4, 4, 0, 0]}>
          {showValueLabels ? (
            <LabelList
              className="fill-foreground tabular-nums"
              dataKey="value"
              fontSize={11}
              formatter={(value) => formatTick(Number(value))}
              position={horizontal ? "right" : "top"}
            />
          ) : null}
        </Bar>
      </BarChart>
    </ChartContainer>
  );
}

function resolveClickedDatum(
  event: unknown,
  data: CategoryDatum[]
): CategoryDatum | undefined {
  if (hasActivePayload(event)) {
    return resolvePayloadDatum(event, data);
  }

  const index = getActiveTooltipIndex(event);
  return typeof index === "number" ? data[index] : undefined;
}

function hasActivePayload(event: unknown): boolean {
  return isRecord(event) && Array.isArray(event.activePayload);
}

function resolvePayloadDatum(
  event: unknown,
  data: CategoryDatum[]
): CategoryDatum | undefined {
  if (!isRecord(event) || !Array.isArray(event.activePayload)) {
    return undefined;
  }

  const matchingKeys = new Set<string>();
  for (const item of event.activePayload) {
    const payload = isRecord(item) ? item.payload : undefined;
    const key = isRecord(payload) ? payload.key : undefined;
    if (typeof key === "string" && data.some((datum) => datum.key === key)) {
      matchingKeys.add(key);
    }
  }

  if (matchingKeys.size !== 1) {
    return undefined;
  }
  const [key] = matchingKeys;
  return data.find((datum) => datum.key === key);
}

function getActiveTooltipIndex(event: unknown): number | undefined {
  if (!isRecord(event)) {
    return undefined;
  }
  const { activeTooltipIndex } = event;
  if (typeof activeTooltipIndex === "number") {
    return Number.isInteger(activeTooltipIndex) ? activeTooltipIndex : undefined;
  }
  if (
    typeof activeTooltipIndex === "string" &&
    activeTooltipIndex.trim() !== ""
  ) {
    const index = Number(activeTooltipIndex);
    return Number.isInteger(index) ? index : undefined;
  }
  return undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function valueLabelMargin(
  showValueLabels: boolean,
  horizontal: boolean
): { right: number } | { top: number } | Record<string, never> {
  if (!showValueLabels) {
    return {};
  }
  return horizontal ? { right: 52 } : { top: 20 };
}

function formatNumberTick(value: number | string): string {
  const numericValue = typeof value === "number" ? value : Number(value);
  return Number.isFinite(numericValue)
    ? NUMBER_FORMATTER.format(numericValue)
    : String(value);
}

function ChartEmpty({ message }: { message: string }) {
  return (
    <div className="grid h-full min-h-24 place-items-center rounded-md border border-dashed bg-muted/20 p-4 text-center text-muted-foreground text-xs">
      {message}
    </div>
  );
}
