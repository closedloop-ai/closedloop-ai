export function computeMean(values: number[]): number {
  if (values.length === 0) {
    return 0;
  }
  return values.reduce((acc, value) => acc + value, 0) / values.length;
}

export function median(values: readonly number[]): number | null {
  if (values.length === 0) {
    return null;
  }
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[mid - 1] + sorted[mid]) / 2
    : sorted[mid];
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

export function clamp01(value: number): number {
  return clamp(value, 0, 1);
}

export function clampPercent(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return clamp(value, 0, 100);
}

export function round(value: number, decimals: number): number {
  const scale = 10 ** decimals;
  return Math.round(value * scale) / scale;
}

export function hasAtMostDecimalPlaces(
  value: number,
  maxDecimalPlaces: number
): boolean {
  if (!Number.isFinite(value) || maxDecimalPlaces < 0) {
    return false;
  }

  const scale = 10 ** maxDecimalPlaces;
  const scaledValue = value * scale;
  const epsilon = Number.EPSILON * Math.max(1, Math.abs(scaledValue));

  return Math.abs(scaledValue - Math.round(scaledValue)) <= epsilon;
}

export function clampNonNegativeCount(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.max(0, Math.floor(value));
}

export function resolveTotalPages(total: number, pageSize: number): number {
  return Math.max(1, Math.ceil(total / pageSize));
}

export function resolveMaxPageIndex(
  maxOffset: number,
  pageSize: number
): number {
  return Math.floor(maxOffset / pageSize);
}

export function resolveCappedTotalPages(
  total: number,
  pageSize: number,
  maxOffset?: number
): number {
  const totalPages = resolveTotalPages(total, pageSize);
  if (maxOffset === undefined) {
    return totalPages;
  }
  return Math.min(resolveMaxPageIndex(maxOffset, pageSize) + 1, totalPages);
}

export function repairOffset(
  requested: number,
  total: number,
  limit: number
): number {
  if (total === 0) {
    return 0;
  }
  return Math.min(requested, Math.floor((total - 1) / limit) * limit);
}
