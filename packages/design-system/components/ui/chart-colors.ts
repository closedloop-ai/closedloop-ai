export const CHART_COLOR_TOKENS = [
  "var(--chart-1)",
  "var(--chart-2)",
  "var(--chart-3)",
  "var(--chart-4)",
  "var(--chart-5)",
  "var(--chart-6)",
  "var(--chart-7)",
  "var(--chart-8)",
  "var(--chart-9)",
  "var(--chart-10)",
] as const;

export type ChartColorPair = {
  base: string;
  soft: string;
  strong: string;
};

export const CHART_COLOR_PAIR_TOKEN_INDEXES = [
  1, 0, 2, 3, 4, 5, 6, 7, 8,
] as const;

export function chartColor(index: number): string {
  const count = CHART_COLOR_TOKENS.length;
  if (!Number.isFinite(index)) {
    return CHART_COLOR_TOKENS[0];
  }
  const slot = ((Math.trunc(index) % count) + count) % count;
  return CHART_COLOR_TOKENS[slot] ?? CHART_COLOR_TOKENS[0];
}

export function chartColorPair(index: number): ChartColorPair {
  const count = CHART_COLOR_PAIR_TOKEN_INDEXES.length;
  if (!Number.isFinite(index)) {
    return chartColorPairForTokenIndex(CHART_COLOR_PAIR_TOKEN_INDEXES[0] ?? 0);
  }
  const slot = ((Math.trunc(index) % count) + count) % count;
  return chartColorPairForTokenIndex(CHART_COLOR_PAIR_TOKEN_INDEXES[slot] ?? 0);
}

export function chartColorPairForTokenIndex(index: number): ChartColorPair {
  return chartColorPairForColor(chartColor(index));
}

export const CHART_SERIES_TOKEN_INDEXES = [5, 7, 2, 0, 4, 6, 9, 1, 3, 8] as const;

export const CHART_SERIES_COLOR_LIMIT = CHART_SERIES_TOKEN_INDEXES.length;

export const CHART_OTHER_SERIES_COLOR =
  "color-mix(in oklch, var(--muted-foreground) 70%, var(--card))";

export function chartSeriesColor(index: number): string {
  if (!Number.isFinite(index)) {
    return CHART_OTHER_SERIES_COLOR;
  }
  const slot = Math.trunc(index);
  if (slot < 0 || slot >= CHART_SERIES_TOKEN_INDEXES.length) {
    return CHART_OTHER_SERIES_COLOR;
  }
  return chartColor(CHART_SERIES_TOKEN_INDEXES[slot]);
}

export function chartColorPairForColor(base: string): ChartColorPair {
  return {
    base,
    soft: `color-mix(in oklch, ${base} 62%, var(--background))`,
    strong: `color-mix(in oklch, ${base} 84%, var(--foreground))`,
  };
}
