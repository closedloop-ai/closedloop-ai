
export const CHART_OTHER_SERIES_KEY = "__chartOtherSeries";

export const CHART_OTHER_SERIES_LABEL = "Other";

export type FoldableSeriesDef = {
  key: string;
  label: string;
};

export type FoldablePointDatum = {
  date: string;
  values: Record<string, number | null>;
};

export type FoldedTimeSeries<
  TSeries extends FoldableSeriesDef,
  TPoint extends FoldablePointDatum,
> = {
  series: (TSeries | FoldableSeriesDef)[];
  points: (TPoint | FoldablePointDatum)[];
  foldedCount: number;
  aggregateKey: string | undefined;
};

export function chartOtherSeriesLabel(
  foldedCount: number,
  noun: string = CHART_OTHER_SERIES_LABEL
): string {
  return `${noun} (${foldedCount})`;
}

export function foldTimeSeriesToMaxSeries<
  TSeries extends FoldableSeriesDef,
  TPoint extends FoldablePointDatum,
>({
  series,
  points,
  maxSeries,
  otherSeriesLabel,
}: {
  series: readonly TSeries[];
  points: readonly TPoint[];
  maxSeries?: number;
  otherSeriesLabel?: string;
}): FoldedTimeSeries<TSeries, TPoint> {
  const cap = resolveSeriesCap(maxSeries);
  if (cap === undefined || series.length <= cap) {
    return {
      aggregateKey: undefined,
      foldedCount: 0,
      points: [...points],
      series: [...series],
    };
  }

  const aggregateKey = resolveAggregateKey(series);
  const keptKeys = selectKeptSeriesKeys(series, points, cap);
  const kept = series.filter((entry) => keptKeys.has(entry.key));
  const foldedKeys = series
    .filter((entry) => !keptKeys.has(entry.key))
    .map((entry) => entry.key);

  const foldedSeries: FoldableSeriesDef = {
    key: aggregateKey,
    label: chartOtherSeriesLabel(foldedKeys.length, otherSeriesLabel),
  };

  const foldedPoints = points.map((point) => ({
    ...point,
    values: {
      ...point.values,
      [aggregateKey]: sumFoldedValues(point.values, foldedKeys),
    },
  }));

  return {
    aggregateKey,
    foldedCount: foldedKeys.length,
    points: foldedPoints,
    series: [foldedSeries, ...kept],
  };
}

export function resolveAggregateKey(
  series: readonly FoldableSeriesDef[]
): string {
  const taken = new Set(series.map((entry) => entry.key));
  let key = CHART_OTHER_SERIES_KEY;
  let suffix = 2;
  while (taken.has(key)) {
    key = `${CHART_OTHER_SERIES_KEY}${suffix}`;
    suffix += 1;
  }
  return key;
}

function resolveSeriesCap(maxSeries: number | undefined): number | undefined {
  if (maxSeries === undefined || !Number.isFinite(maxSeries)) {
    return undefined;
  }
  const cap = Math.trunc(maxSeries);
  return cap > 0 ? cap : undefined;
}

function selectKeptSeriesKeys(
  series: readonly FoldableSeriesDef[],
  points: readonly FoldablePointDatum[],
  cap: number
): Set<string> {
  const totals = new Map<string, number>();
  for (const entry of series) {
    totals.set(entry.key, 0);
  }
  for (const point of points) {
    for (const entry of series) {
      const value = point.values[entry.key];
      if (typeof value === "number" && Number.isFinite(value)) {
        totals.set(entry.key, (totals.get(entry.key) ?? 0) + Math.abs(value));
      }
    }
  }
  const ranked = series
    .map((entry, index) => ({ index, key: entry.key }))
    .sort((a, b) => {
      const delta = (totals.get(b.key) ?? 0) - (totals.get(a.key) ?? 0);
      return delta === 0 ? a.index - b.index : delta;
    });
  return new Set(ranked.slice(0, cap).map((entry) => entry.key));
}

function sumFoldedValues(
  values: Record<string, number | null>,
  keys: readonly string[]
): number | null {
  let total = 0;
  for (const key of keys) {
    const value: number | null | undefined = values[key];
    if (value === undefined) {
      continue;
    }
    if (typeof value !== "number" || !Number.isFinite(value)) {
      return null;
    }
    total += value;
  }
  return total;
}
