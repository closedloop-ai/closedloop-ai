import {
  residualSeries,
  type TimeSeries,
  type TimeSeriesSeries,
} from "@closedloop-ai/loops-api/insights";
import { numberOrZero as num } from "./db-helpers.js";
import { eachDay, type Range } from "./local-insights-range.js";
import { allocateRoundedUsdValues } from "./usd-allocation.js";

const MAX_MODEL_SERIES = 6;

const PR_TREND_SERIES: TimeSeriesSeries[] = [
  { key: "agent", label: "Agent-raised" },
  { key: "manual", label: "Manual/untracked" },
];

export function buildModelSeries(
  rows: Array<{
    day: string;
    model: string;
    value: number;
    tokens: number | bigint;
  }>,
  range: Range
): { spend: TimeSeries; tokens: TimeSeries } {
  const totalsByModel = new Map<string, number>();
  for (const r of rows) {
    totalsByModel.set(
      r.model,
      (totalsByModel.get(r.model) ?? 0) + num(r.value)
    );
  }
  const topModels = [...totalsByModel.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, MAX_MODEL_SERIES)
    .map(([model]) => model);
  const topSet = new Set(topModels);
  const residual = residualSeries(topModels);
  const seriesKey = (model: string) =>
    topSet.has(model) ? model : residual.key;
  const usesOther = rows.some((r) => !topSet.has(r.model));

  const series: TimeSeriesSeries[] = topModels.map((model) => ({
    key: model,
    label: model,
  }));
  if (usesOther) {
    series.push({ key: residual.key, label: residual.label });
  }

  const spendByDay = new Map<string, Record<string, number>>();
  const tokensByDay = new Map<string, Record<string, number>>();
  for (const r of rows) {
    const key = seriesKey(r.model);
    const spendDay = spendByDay.get(r.day) ?? createDayTotals();
    addDayTotal(spendDay, key, num(r.value));
    spendByDay.set(r.day, spendDay);
    const tokenDay = tokensByDay.get(r.day) ?? createDayTotals();
    addDayTotal(tokenDay, key, num(r.tokens));
    tokensByDay.set(r.day, tokenDay);
  }

  const days = eachDay(range.trendStartIso, range.elapsedEndIso);
  const spend: TimeSeries = {
    series,
    points: days.map((date) => ({
      date,
      values: allocateRoundedUsdValues(spendByDay.get(date) ?? {}),
    })),
  };
  const tokens: TimeSeries = {
    series,
    points: days.map((date) => ({
      date,
      values: { ...tokensByDay.get(date) },
    })),
  };
  return { spend, tokens };
}

export function gapFilledSeries(
  countsByDay: Map<string, number>,
  range: Range,
  series: TimeSeriesSeries,
  gapValue: number | null = 0
): TimeSeries {
  const points = eachDay(range.trendStartIso, range.elapsedEndIso).map(
    (date) => ({
      date,
      values: { [series.key]: countsByDay.get(date) ?? gapValue },
    })
  );
  return { series: [series], points };
}

export function prSplitSeries(
  countsByDay: Map<string, { total: number; agent: number }>,
  range: Range
): TimeSeries {
  const points = eachDay(range.trendStartIso, range.elapsedEndIso).map(
    (date) => {
      const counts = countsByDay.get(date);
      const total = counts?.total ?? 0;
      const agent = counts?.agent ?? 0;
      return {
        date,
        values: { agent, manual: total - agent, merged: total },
      };
    }
  );
  return { series: PR_TREND_SERIES, points };
}

function createDayTotals(): Record<string, number> {
  return Object.create(null);
}

function addDayTotal(
  totals: Record<string, number>,
  key: string,
  value: number
): void {
  if (Object.hasOwn(totals, key)) {
    totals[key] += value;
    return;
  }
  Object.defineProperty(totals, key, {
    configurable: true,
    enumerable: true,
    value,
    writable: true,
  });
}
