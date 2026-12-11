import {
  formatCompact as formatCompactValue,
  formatCost,
  formatCurrencyWhole,
  formatNumber,
  KPI_NO_VALUE,
} from "@repo/app/shared/lib/format-utils";

export const NO_VALUE = KPI_NO_VALUE;

const MINUTES_PER_HOUR = 60;

const HOURS_FORMATTER = new Intl.NumberFormat("en-US", {
  maximumFractionDigits: 1,
  minimumFractionDigits: 1,
});
const PERCENT_FORMATTER = new Intl.NumberFormat("en-US", {
  maximumFractionDigits: 0,
});

export function minutesToHours(minutes: number): number {
  return minutes / MINUTES_PER_HOUR;
}

export function toPercent(part: number, whole: number): number {
  return whole > 0 ? (part / whole) * 100 : 0;
}

export function formatHours(hours: number | null): string {
  return hours === null ? NO_VALUE : `${HOURS_FORMATTER.format(hours)} h`;
}

export function formatCount(value: number | null): string {
  return value === null ? NO_VALUE : formatNumber(value);
}

export function formatPercent(value: number | null): string {
  return value === null ? NO_VALUE : `${PERCENT_FORMATTER.format(value)}%`;
}

export function formatUsd(value: number | null): string {
  return value === null ? NO_VALUE : formatCurrencyWhole(value);
}

export function formatUsdExact(value: number | null): string {
  return value === null ? NO_VALUE : formatCost(value);
}

export function formatCompact(value: number | null): string {
  return value === null ? NO_VALUE : formatCompactValue(value);
}

export function formatUsdRange(
  low: number | null,
  high: number | null
): string {
  if (low === null || high === null) {
    return NO_VALUE;
  }
  return `${formatCurrencyWhole(low)} to ${formatCurrencyWhole(high)}`;
}

export function formatBucketDate(date: string): string {
  const parts = date.split("-");
  return parts.length === DATE_PART_COUNT ? `${parts[1]}/${parts[2]}` : date;
}

const DATE_PART_COUNT = 3;

export function formatSessions(count: number | null): string {
  if (count === null) {
    return `${NO_VALUE} sessions`;
  }
  return `${formatNumber(count)} ${count === 1 ? "session" : "sessions"}`;
}
