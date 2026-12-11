import { residualSeries } from "@closedloop-ai/loops-api/insights";
import type {
  CategoryBucket,
  TimeSeries,
  TimeSeriesSeries,
} from "@repo/api/src/types/insights";
import { eachDayKey } from "../lib/daily-buckets";
import { round } from "./buckets";

const MAX_MODEL_SERIES = 6;

export type ModelUsageDayRow = {
  day: string;
  model: string;
  cost: number;
  tokens: number;
};

export function modelUsageSeries(
  rows: ModelUsageDayRow[],
  breakdown: CategoryBucket[],
  start: Date,
  end: Date,
  timeZone?: string
): { spend: TimeSeries; tokens: TimeSeries } {
  const topModels = breakdown
    .slice(0, MAX_MODEL_SERIES)
    .map((bucket) => bucket.key);
  return {
    spend: stackModelSeries(rows, topModels, start, end, timeZone, {
      valueOf: (row) => row.cost,
      round: (value) => round(value, 2),
    }),
    tokens: stackModelSeries(rows, topModels, start, end, timeZone, {
      valueOf: (row) => row.tokens,
      round: Math.round,
    }),
  };
}

function stackModelSeries(
  rows: ModelUsageDayRow[],
  topModels: string[],
  start: Date,
  end: Date,
  timeZone: string | undefined,
  metric: {
    valueOf: (row: ModelUsageDayRow) => number;
    round: (value: number) => number;
  }
): TimeSeries {
  const topSet = new Set(topModels);
  const residual = residualSeries(topModels);
  const seriesKey = (model: string) =>
    topSet.has(model) ? model : residual.key;

  const byDay = new Map<string, Record<string, number>>();
  for (const row of rows) {
    const day = byDay.get(row.day) ?? emptyValueBucket();
    const sKey = seriesKey(row.model);
    day[sKey] = (day[sKey] ?? 0) + metric.valueOf(row);
    byDay.set(row.day, day);
  }

  const usesOther = rows.some((row) => !topSet.has(row.model));
  const series: TimeSeriesSeries[] = topModels.map((model) => ({
    key: model,
    label: model,
  }));
  if (usesOther) {
    series.push({ key: residual.key, label: residual.label });
  }

  const valueKeys = usesOther ? [...topModels, residual.key] : topModels;
  const points = eachDayKey(start, end, timeZone).map((date) => {
    const raw = byDay.get(date) ?? emptyValueBucket();
    const rounded: Record<string, number> = emptyValueBucket();
    for (const key of valueKeys) {
      const value = raw[key];
      if (value !== undefined) {
        rounded[key] = metric.round(value);
      }
    }
    return { date, values: rounded };
  });
  return { series, points };
}

function emptyValueBucket(): Record<string, number> {
  return Object.create(null) as Record<string, number>;
}
