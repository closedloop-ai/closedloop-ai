import { computeMean, median as sharedMedian } from "../../utils/math.ts";

function median(values: number[]): number | null {
  return sharedMedian(values);
}

function mean(values: number[]): number | null {
  if (values.length === 0) {
    return null;
  }
  return computeMean(values);
}

function sum(values: number[]): number | null {
  if (values.length === 0) {
    return null;
  }
  return values.reduce((acc, value) => acc + value, 0);
}

function count(values: number[]): number {
  return values.length;
}

function ratio(
  numerator: number,
  denominator: number,
  scale = 1
): number | null {
  if (denominator === 0) {
    return null;
  }
  return (numerator / denominator) * scale;
}

function round(value: number | null, decimals: number): number | null {
  if (value === null) {
    return null;
  }
  const scale = 10 ** decimals;
  return Math.round(value * scale) / scale;
}

export const aggregations = {
  median,
  mean,
  sum,
  count,
} as const;
export type AggregationKey = keyof typeof aggregations;

export { count, mean, median, ratio, round, sum };
