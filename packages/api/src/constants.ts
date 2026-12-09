export const DATE_ONLY_REGEX = /^\d{4}-\d{2}-\d{2}$/;

export const MAX_AUTHORITATIVE_COST_USD = 100_000_000;

export function canStoreAuthoritativeCostUsd(value: number): boolean {
  return (
    Number.isFinite(value) &&
    Math.abs(Number(value.toFixed(6))) < MAX_AUTHORITATIVE_COST_USD
  );
}

const UTC_DAY_CUTOFF_HOUR = 11;
const HOUR_MS = 3_600_000;

export function storedCalendarDay(date: Date): Date {
  const day = new Date(date.getTime() + (24 - UTC_DAY_CUTOFF_HOUR) * HOUR_MS);
  day.setUTCHours(0, 0, 0, 0);
  return day;
}
