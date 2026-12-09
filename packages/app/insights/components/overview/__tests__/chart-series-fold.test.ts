import {
  CHART_OTHER_SERIES_KEY,
  chartOtherSeriesLabel,
  type FoldablePointDatum,
  type FoldableSeriesDef,
  foldTimeSeriesToMaxSeries,
} from "@repo/design-system/components/ui/chart-series-fold";
import { describe, expect, it } from "vitest";

function seriesOf(keys: readonly string[]): FoldableSeriesDef[] {
  return keys.map((key) => ({ key, label: key }));
}

function pointOf(
  date: string,
  values: Record<string, number | null>
): FoldablePointDatum {
  return { date, values };
}

describe("foldTimeSeriesToMaxSeries cap resolution", () => {
  const series = seriesOf(["a", "b", "c"]);
  const points = [pointOf("2026-07-01", { a: 3, b: 2, c: 1 })];

  it.each([
    ["absent", undefined],
    ["zero", 0],
    ["negative", -5],
    ["fractional below one", 0.5],
    ["not a number", Number.NaN],
  ])("treats a %s cap as no cap at all", (_label, maxSeries) => {
    const folded = foldTimeSeriesToMaxSeries({ maxSeries, points, series });

    expect(folded.foldedCount).toBe(0);
    expect(folded.series).toHaveLength(series.length);
  });

  it("truncates a fractional cap rather than folding on a partial series", () => {
    const wider = seriesOf(["a", "b", "c", "d"]);
    const widerPoints = [pointOf("2026-07-01", { a: 4, b: 3, c: 2, d: 1 })];

    const folded = foldTimeSeriesToMaxSeries({
      maxSeries: 2.9,
      points: widerPoints,
      series: wider,
    });

    expect(folded.foldedCount).toBe(2);
    expect(folded.series).toHaveLength(3);
  });

  it("folds a single overflow series rather than drawing one series past the cap", () => {
    const folded = foldTimeSeriesToMaxSeries({ maxSeries: 2, points, series });

    expect(folded.foldedCount).toBe(1);
    expect(folded.aggregateKey).toBe(CHART_OTHER_SERIES_KEY);
    expect(folded.series.map((entry) => entry.key)).toEqual([
      CHART_OTHER_SERIES_KEY,
      "a",
      "b",
    ]);
    expect(folded.series[0].label).toBe("Other (1)");
  });

  it("never asks for a palette slot at or beyond the cap, at any population size", () => {
    const cap = 4;
    for (let population = 1; population <= 12; population += 1) {
      const keys = Array.from({ length: population }, (_u, i) => `s${i}`);
      const folded = foldTimeSeriesToMaxSeries({
        maxSeries: cap,
        points: [
          pointOf(
            "2026-07-01",
            Object.fromEntries(keys.map((k, i) => [k, population - i]))
          ),
        ],
        series: seriesOf(keys),
      });

      const kept = folded.series.filter(
        (entry) => entry.key !== folded.aggregateKey
      ).length;
      expect(kept).toBeLessThanOrEqual(cap);
      expect(kept + folded.foldedCount).toBe(population);
    }
  });

  it("leaves a population equal to the cap untouched", () => {
    const folded = foldTimeSeriesToMaxSeries({ maxSeries: 3, points, series });

    expect(folded.foldedCount).toBe(0);
    expect(folded.series.map((entry) => entry.key)).toEqual(["a", "b", "c"]);
    expect(folded.points[0].values).not.toHaveProperty(CHART_OTHER_SERIES_KEY);
  });
});

describe("foldTimeSeriesToMaxSeries aggregate arithmetic", () => {
  it("keeps the stacked total identical to the uncapped total, bucket by bucket", () => {
    const series = seriesOf(["a", "b", "c", "d", "e"]);
    const points = [
      pointOf("2026-07-01", { a: 50, b: 40, c: 30, d: 20, e: 10 }),
      pointOf("2026-07-02", { a: 5, b: 4, c: 3, d: 2, e: 1 }),
    ];

    const folded = foldTimeSeriesToMaxSeries({ maxSeries: 2, points, series });

    for (const [index, point] of folded.points.entries()) {
      const uncappedTotal = series.reduce(
        (sum, entry) => sum + (points[index].values[entry.key] ?? 0),
        0
      );
      const foldedTotal = folded.series.reduce(
        (sum, entry) => sum + (point.values[entry.key] ?? 0),
        0
      );
      expect(foldedTotal).toBe(uncappedTotal);
    }
  });

  it("sums only the folded keys into the aggregate band", () => {
    const series = seriesOf(["a", "b", "c", "d"]);
    const points = [pointOf("2026-07-01", { a: 100, b: 50, c: 7, d: 3 })];

    const folded = foldTimeSeriesToMaxSeries({ maxSeries: 2, points, series });

    expect(folded.points[0].values[CHART_OTHER_SERIES_KEY]).toBe(10);
  });

  it("reports the aggregate as unmeasured when every folded series is a gap", () => {
    const series = seriesOf(["a", "b", "c"]);
    const points = [pointOf("2026-07-01", { a: 100, b: null, c: null })];

    const folded = foldTimeSeriesToMaxSeries({ maxSeries: 1, points, series });

    expect(folded.points[0].values[CHART_OTHER_SERIES_KEY]).toBeNull();
  });

  it("keeps a missing key as 0, matching the chart's documented default", () => {
    const series = seriesOf(["a", "b", "c"]);
    const points = [pointOf("2026-07-01", { a: 100 })];

    const folded = foldTimeSeriesToMaxSeries({ maxSeries: 1, points, series });

    expect(folded.points[0].values[CHART_OTHER_SERIES_KEY]).toBe(0);
  });

  it("reports a PARTIALLY unknown bucket as unknown, not as the subtotal it can see", () => {
    const series = seriesOf(["a", "b", "c"]);
    const points = [pointOf("2026-07-01", { a: 100, b: null, c: 4 })];

    const folded = foldTimeSeriesToMaxSeries({ maxSeries: 1, points, series });

    expect(folded.points[0].values[CHART_OTHER_SERIES_KEY]).toBeNull();
  });

  it.each([
    ["NaN", Number.NaN],
    ["+Infinity", Number.POSITIVE_INFINITY],
    ["-Infinity", Number.NEGATIVE_INFINITY],
  ])(
    "reports a bucket as unknown when a folded value is %s, instead of dropping it",
    (_label, malformed) => {
      const series = seriesOf(["a", "b", "c"]);
      const points = [pointOf("2026-07-01", { a: 100, b: malformed, c: 4 })];

      const folded = foldTimeSeriesToMaxSeries({
        maxSeries: 1,
        points,
        series,
      });

      expect(folded.points[0].values[CHART_OTHER_SERIES_KEY]).toBeNull();
    }
  );

  it("does not fabricate 0 for a bucket whose folded values are all malformed", () => {
    const series = seriesOf(["a", "b", "c"]);
    const points = [
      pointOf("2026-07-01", {
        a: 100,
        b: Number.NaN,
        c: Number.POSITIVE_INFINITY,
      }),
    ];

    const folded = foldTimeSeriesToMaxSeries({ maxSeries: 1, points, series });

    const value = folded.points[0].values[CHART_OTHER_SERIES_KEY];
    expect(value).toBeNull();
    expect(value).not.toBe(0);
  });

  it("still sums a fully-known bucket, including keys that are merely absent", () => {
    const series = seriesOf(["a", "b", "c", "d"]);
    const points = [pointOf("2026-07-01", { a: 100, b: 5, c: 4 })];

    const folded = foldTimeSeriesToMaxSeries({ maxSeries: 1, points, series });

    expect(folded.points[0].values[CHART_OTHER_SERIES_KEY]).toBe(9);
  });
});

describe("foldTimeSeriesToMaxSeries selection", () => {
  it("ranks on absolute magnitude so a negative-swinging series is not folded as if empty", () => {
    const series = seriesOf(["a", "b", "c", "d"]);
    const points = [
      pointOf("2026-07-01", { a: 100, b: 80, c: 5, d: 4 }),
      pointOf("2026-07-02", { a: 100, b: -80, c: 5, d: 4 }),
    ];

    const folded = foldTimeSeriesToMaxSeries({ maxSeries: 2, points, series });

    expect(folded.series.map((entry) => entry.key)).toEqual([
      CHART_OTHER_SERIES_KEY,
      "a",
      "b",
    ]);
  });

  it("breaks ties on the caller's original order, so the same data folds the same way", () => {
    const series = seriesOf(["a", "b", "c", "d"]);
    const points = [pointOf("2026-07-01", { a: 10, b: 10, c: 10, d: 10 })];

    const folded = foldTimeSeriesToMaxSeries({ maxSeries: 2, points, series });

    expect(folded.series.map((entry) => entry.key)).toEqual([
      CHART_OTHER_SERIES_KEY,
      "a",
      "b",
    ]);
  });

  it("keeps the reserved aggregate key clear of a caller that already owns it", () => {
    const series = seriesOf([CHART_OTHER_SERIES_KEY, "b", "c", "d"]);
    const points = [
      pointOf("2026-07-01", {
        [CHART_OTHER_SERIES_KEY]: 100,
        b: 50,
        c: 2,
        d: 1,
      }),
    ];

    const folded = foldTimeSeriesToMaxSeries({ maxSeries: 2, points, series });

    expect(folded.aggregateKey).not.toBe(CHART_OTHER_SERIES_KEY);
    expect(folded.points[0].values[CHART_OTHER_SERIES_KEY]).toBe(100);
    expect(folded.points[0].values[folded.aggregateKey as string]).toBe(3);
  });

  it("emits kept series in the caller's original order, not ranked order", () => {
    const series = seriesOf(["small", "big"]);
    const points = [pointOf("2026-07-01", { small: 1, big: 100 })];

    const folded = foldTimeSeriesToMaxSeries({ maxSeries: 2, points, series });

    expect(folded.series.map((entry) => entry.key)).toEqual(["small", "big"]);
    expect(folded.foldedCount).toBe(0);
  });
});

describe("chartOtherSeriesLabel", () => {
  it("always states how many series the band stands for", () => {
    expect(chartOtherSeriesLabel(7, "Other models")).toBe("Other models (7)");
  });

  it("falls back to a generic noun when the caller has none to give", () => {
    expect(chartOtherSeriesLabel(3)).toBe("Other (3)");
  });
});
