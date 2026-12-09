"use client";

import * as React from "react";
import { Cell, Pie, PieChart } from "recharts";
import { CHART_OTHER_SERIES_COLOR, chartColor } from "./chart-colors";
import {
  chartOtherSeriesLabel,
  resolveAggregateKey,
} from "./chart-series-fold";
import {
  type ChartConfig,
  ChartContainer,
  ChartLegend,
  ChartLegendContent,
  ChartTooltip,
  ChartTooltipContent,
} from "./chart";
import {
  type DonutSliceTexture,
  DonutSliceTextureDefs,
  donutSliceMarkColor,
  donutSliceTextureBackground,
  donutSliceTextureId,
  isTexturedSlice,
  LEGEND_SWATCH_TILE_PX,
  ownValue,
} from "./donut-slice-textures";

const DONUT_SERIES_KEY = "key";

export const DONUT_SLICE_SEPARATOR_COLOR = "var(--card)";
export const DONUT_SLICE_SEPARATOR_WIDTH = 2;

export type DonutDatum = {
  key: string;
  label: string;
  value: number;
};

export function DonutChart({
  data,
  emptyMessage = "No data",
  valueFormatter,
  colorByKey,
  textureByKey,
  textureMarkColorByKey,
  showSharePercent = false,
  total,
  omittedCount,
  otherSeriesLabel,
}: {
  data: DonutDatum[];
  emptyMessage?: string;
  valueFormatter?: (value: number) => string;
  colorByKey?: Readonly<Record<string, string>>;
  textureByKey?: Readonly<Record<string, DonutSliceTexture>>;
  textureMarkColorByKey?: Readonly<Record<string, string>>;
  showSharePercent?: boolean;
  total?: number;
  omittedCount?: number;
  otherSeriesLabel?: string;
}) {
  const instanceId = React.useId();
  const sliceSum = data.reduce((sum, slice) => sum + slice.value, 0);
  if (sliceSum === 0) {
    return (
      <div className="grid h-full min-h-24 place-items-center rounded-md border border-dashed bg-muted/20 p-4 text-center text-muted-foreground text-xs">
        {emptyMessage}
      </div>
    );
  }

  const residual = residualSlice({
    data,
    sliceSum,
    total,
    omittedCount,
    otherSeriesLabel,
  });
  const slices = residual ? [...data, residual] : data;
  const denominator = sliceSum + (residual?.value ?? 0);
  const shares = showSharePercent ? allocateShares(slices, denominator) : [];
  const config: ChartConfig = {};
  const resolvedColorByKey: Record<string, string> = {};
  for (let i = 0; i < slices.length; i++) {
    const slice = slices[i];
    const color =
      slice === residual
        ? CHART_OTHER_SERIES_COLOR
        : (ownValue(colorByKey, slice.key) ?? chartColor(i));
    const swatchTexture = donutSliceTextureBackground(
      ownValue(textureByKey, slice.key),
      color,
      {
        markColor: donutSliceMarkColor(textureMarkColorByKey, slice.key),
        tilePx: LEGEND_SWATCH_TILE_PX,
      }
    );
    config[slice.key] = {
      label: showSharePercent
        ? `${slice.label} ${shares[i]}%`
        : slice.label,
      color,
      ...(swatchTexture ? { swatchTexture } : {}),
    };
    resolvedColorByKey[slice.key] = color;
  }

  return (
    <ChartContainer className="h-full w-full" config={config}>
      <PieChart>
        {textureByKey ? (
          <DonutSliceTextureDefs
            colorByKey={resolvedColorByKey}
            instanceId={instanceId}
            markColorByKey={textureMarkColorByKey}
            textureByKey={textureByKey}
          />
        ) : null}
        <ChartTooltip
          content={
            <ChartTooltipContent
              hideLabel
              nameKey={DONUT_SERIES_KEY}
              valueFormatter={valueFormatter}
            />
          }
        />
        <Pie
          data={slices}
          dataKey="value"
          innerRadius="55%"
          nameKey={DONUT_SERIES_KEY}
          outerRadius="80%"
          stroke={DONUT_SLICE_SEPARATOR_COLOR}
          strokeWidth={DONUT_SLICE_SEPARATOR_WIDTH}
        >
          {slices.map((slice) => (
            <Cell
              fill={
                isTexturedSlice(ownValue(textureByKey, slice.key))
                  ? `url(#${donutSliceTextureId(instanceId, slice.key)})`
                  : resolvedColorByKey[slice.key]
              }
              key={slice.key}
            />
          ))}
        </Pie>
        <ChartLegend
          content={
            <ChartLegendContent interactive={false} nameKey={DONUT_SERIES_KEY} />
          }
        />
      </PieChart>
    </ChartContainer>
  );
}

const PERCENT_SCALE = 100;

function allocateShares(data: DonutDatum[], total: number): number[] {
  if (total === 0) {
    return data.map(() => 0);
  }
  const exact = data.map((slice) => (slice.value / total) * PERCENT_SCALE);
  const floors = exact.map((value) => Math.floor(value));
  let leftover = PERCENT_SCALE - floors.reduce((sum, value) => sum + value, 0);
  const byRemainder = exact
    .map((value, index) => ({ index, remainder: value - floors[index] }))
    .sort((a, b) => b.remainder - a.remainder || a.index - b.index);
  const shares = [...floors];
  for (const { index } of byRemainder) {
    if (leftover <= 0) {
      break;
    }
    shares[index] += 1;
    leftover -= 1;
  }
  return shares;
}

function residualSlice({
  data,
  sliceSum,
  total,
  omittedCount,
  otherSeriesLabel,
}: {
  data: DonutDatum[];
  sliceSum: number;
  total: number | undefined;
  omittedCount: number | undefined;
  otherSeriesLabel: string | undefined;
}): DonutDatum | undefined {
  if (total === undefined || !Number.isFinite(total) || total <= sliceSum) {
    return undefined;
  }
  if (
    omittedCount === undefined ||
    !Number.isInteger(omittedCount) ||
    omittedCount < 1
  ) {
    return undefined;
  }
  return {
    key: resolveAggregateKey(data),
    label: chartOtherSeriesLabel(omittedCount, otherSeriesLabel),
    value: total - sliceSum,
  };
}
