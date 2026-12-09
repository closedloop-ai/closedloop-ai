import { stableUtcListWindow } from "@closedloop-ai/loops-api/stable-utc-window";
import { formatBinaryBytesWithDecimalLabels } from "@repo/lib/format-bytes";
import {
  DEFAULT_TIMEZONE_MODE,
  TimezoneMode,
} from "./date-window-timezone-mode";

const B = 1_000_000_000;
const M = 1_000_000;
const K = 1000;

export function formatTokenCount(count: number): string {
  if (count >= B) {
    return `${(count / B).toFixed(2)}B`;
  }
  if (count >= M) {
    const divided = count / M;
    if (divided >= 999.995) {
      return `${(count / B).toFixed(2)}B`;
    }
    return `${divided.toFixed(2)}M`;
  }
  if (count >= K) {
    const divided = count / K;
    if (divided >= 999.995) {
      return `${(count / M).toFixed(2)}M`;
    }
    return `${divided.toFixed(2)}k`;
  }
  return count.toString();
}

export function formatDuration(
  startedAt: Date | string | null,
  completedAt: Date | string | null
): string {
  if (!startedAt) {
    return "-";
  }
  const start = new Date(startedAt).getTime();
  const end = completedAt ? new Date(completedAt).getTime() : Date.now();
  if (Number.isNaN(start) || Number.isNaN(end)) {
    return "-";
  }
  return formatElapsedMs(end - start);
}

export function getDurationScaleMinutes(
  startedAt: Date | string | null,
  completedAt: Date | string | null
): number {
  if (!startedAt) {
    return 1;
  }
  const start = new Date(startedAt).getTime();
  const end = completedAt ? new Date(completedAt).getTime() : Date.now();
  if (Number.isNaN(start) || Number.isNaN(end)) {
    return 1;
  }

  const totalSeconds = Math.max(0, Math.floor((end - start) / 1000));
  return Math.max(1, Math.ceil(totalSeconds / 60));
}

export function buildSearchParams(
  filters: Record<string, unknown>
): URLSearchParams {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (value === undefined || value === null) {
      continue;
    }
    if (Array.isArray(value)) {
      for (const entry of value) {
        if (entry !== undefined && entry !== null) {
          params.append(key, String(entry));
        }
      }
      continue;
    }
    params.set(key, String(value));
  }
  return params;
}

export const DateRange = {
  Last7Days: "7d",
  Last30Days: "30d",
  Last60Days: "60d",
  Last90Days: "90d",
  AllTime: "all",
} as const;

export type DateRange = (typeof DateRange)[keyof typeof DateRange];

export const DATE_RANGES: readonly DateRange[] = Object.values(DateRange);

export const DEFAULT_DATE_RANGE: DateRange = DateRange.Last7Days;

export const DATE_RANGE_LABELS: Record<DateRange, string> = {
  "7d": "Last 7 days",
  "30d": "Last 30 days",
  "60d": "Last 60 days",
  "90d": "Last 90 days",
  all: "All time",
};

export const DATE_RANGE_SHORT_LABELS: Record<DateRange, string> = {
  "7d": "7d",
  "30d": "30d",
  "60d": "60d",
  "90d": "90d",
  all: "All",
};

export function parseDateRange(value: string | null): DateRange {
  return isDateRange(value) ? value : DEFAULT_DATE_RANGE;
}

export function getStartIsoForDays(
  days: number | undefined,
  now: Date = new Date()
): string | undefined {
  if (days === undefined) {
    return undefined;
  }
  const date = new Date(now);
  date.setDate(date.getDate() - days);
  return date.toISOString();
}

const DATE_RANGE_DAYS: Record<Exclude<DateRange, "all">, number> = {
  "7d": 7,
  "30d": 30,
  "60d": 60,
  "90d": 90,
};

export function getStartDateForRange(
  range: DateRange,
  now: Date = new Date()
): string | undefined {
  return getStartIsoForDays(
    range === "all" ? undefined : DATE_RANGE_DAYS[range],
    now
  );
}

export function getDateWindowForRange(
  range: DateRange,
  now: Date = new Date()
): { startDate?: string; endDate?: string } {
  const startDate = getStartDateForRange(range, now);
  return startDate ? { startDate, endDate: now.toISOString() } : {};
}

export function getStableUtcDateWindowForRange(
  range: DateRange,
  now: Date = new Date()
): { startDate?: string; endDate?: string } {
  return stableUtcListWindow(
    range === "all" ? null : DATE_RANGE_DAYS[range],
    now
  );
}

export function dateRangeToLookbackDays(range: DateRange): number | null {
  return range === "all" ? null : DATE_RANGE_DAYS[range];
}

export function formatCost(cost: number | undefined): string {
  return `$${(cost ?? 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

const PRECISE_COST_MAX_FRACTION_DIGITS = 4;

const PRECISE_COST_SMALLEST_UNIT = 10 ** -PRECISE_COST_MAX_FRACTION_DIGITS;

const PRECISE_COST_ZERO_ROUNDING_FLOOR = PRECISE_COST_SMALLEST_UNIT / 2;

export const PRECISE_COST_BELOW_FLOOR = `< $${PRECISE_COST_SMALLEST_UNIT.toFixed(
  PRECISE_COST_MAX_FRACTION_DIGITS
)}`;

export const PRECISE_COST_ABOVE_NEGATIVE_FLOOR = `> -$${PRECISE_COST_SMALLEST_UNIT.toFixed(
  PRECISE_COST_MAX_FRACTION_DIGITS
)}`;

export function formatCostPrecise(cost: number | undefined): string {
  const value = cost ?? 0;
  const abs = Math.abs(value);
  if (abs === 0 || abs >= 0.01) {
    return formatCost(value);
  }
  if (abs < PRECISE_COST_ZERO_ROUNDING_FLOOR) {
    return value < 0
      ? PRECISE_COST_ABOVE_NEGATIVE_FLOOR
      : PRECISE_COST_BELOW_FLOOR;
  }
  return `$${value.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: PRECISE_COST_MAX_FRACTION_DIGITS,
  })}`;
}

const TRAILING_ZERO_DECIMAL = /\.0$/;

function trimTrailingZero(value: number): string {
  return value.toFixed(1).replace(TRAILING_ZERO_DECIMAL, "");
}

export function formatCompact(value: number): string {
  const abs = Math.abs(value);
  if (abs >= B) {
    return `${trimTrailingZero(value / B)}B`;
  }
  if (abs >= M) {
    if (abs / M >= TIER_CARRY_THRESHOLD) {
      return `${trimTrailingZero(value / B)}B`;
    }
    return `${trimTrailingZero(value / M)}M`;
  }
  if (abs >= K) {
    if (abs / K >= TIER_CARRY_THRESHOLD) {
      return `${trimTrailingZero(value / M)}M`;
    }
    return `${trimTrailingZero(value / K)}k`;
  }
  return `${Math.round(value)}`;
}

export function formatNumber(value: number, isFractional = false): string {
  if (isFractional && Math.abs(value) < 10) {
    return value.toLocaleString("en-US", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
  }
  return Math.round(value).toLocaleString("en-US");
}

const TIER_CARRY_THRESHOLD = 999.95;

export function formatCurrencyWhole(cost: number | undefined): string {
  const value = cost ?? 0;
  if (value !== 0 && Math.round(value) === 0) {
    if (Math.abs(value) < PRECISE_COST_ZERO_ROUNDING_FLOOR) {
      return value < 0
        ? WHOLE_CURRENCY_ABOVE_NEGATIVE_FLOOR
        : WHOLE_CURRENCY_BELOW_FLOOR;
    }
    return formatCostPrecise(value);
  }
  return `$${Math.round(value).toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
}

const WHOLE_CURRENCY_BOUND_UNIT = 0.01;

export const WHOLE_CURRENCY_BELOW_FLOOR = `< $${WHOLE_CURRENCY_BOUND_UNIT.toFixed(2)}`;

export const WHOLE_CURRENCY_ABOVE_NEGATIVE_FLOOR = `> -$${WHOLE_CURRENCY_BOUND_UNIT.toFixed(2)}`;

export const KPI_NO_VALUE = "—";

export function formatCountOrDash(value: number | null | undefined): string {
  return typeof value === "number" && Number.isFinite(value)
    ? COUNT_FORMAT.format(value)
    : KPI_NO_VALUE;
}

const COUNT_FORMAT = new Intl.NumberFormat("en-US");

export function formatCurrencyTileValue(
  value: number | null | undefined
): string {
  if (value == null || !Number.isFinite(value)) {
    return KPI_NO_VALUE;
  }
  return formatCurrencyWhole(value);
}

const LOC_PER_DOLLAR_TWO_DP_FLOOR = 0.01;

const LOC_PER_DOLLAR_SMALL_SIGNIFICANT_DIGITS = 2;

export function formatLocPerDollar(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) {
    return KPI_NO_VALUE;
  }
  const small = smallRatioDigits(value);
  if (small !== null) {
    return small;
  }
  return formatNumber(value, true);
}

export function formatPenseroPointsPerDollar(
  value: number | null | undefined
): string {
  if (value == null || !Number.isFinite(value)) {
    return KPI_NO_VALUE;
  }
  const small = smallRatioDigits(value);
  if (small !== null) {
    return small;
  }
  return value.toLocaleString("en-US", {
    maximumFractionDigits: PENSERO_POINTS_FRACTION_DIGITS,
  });
}

const PENSERO_POINTS_FRACTION_DIGITS = 1;

const LOC_PER_DOLLAR_COLUMN_FRACTION_DIGITS = 2;

const LOC_PER_DOLLAR_COLUMN_BELOW_FLOOR = "< 0.01";

export function formatLocPerDollarColumn(
  value: number | null | undefined
): string {
  if (value == null || !Number.isFinite(value)) {
    return KPI_NO_VALUE;
  }
  const magnitude = Math.abs(value);
  if (magnitude > 0 && magnitude < LOC_PER_DOLLAR_TWO_DP_FLOOR) {
    return LOC_PER_DOLLAR_COLUMN_BELOW_FLOOR;
  }
  return value.toLocaleString("en-US", {
    maximumFractionDigits: LOC_PER_DOLLAR_COLUMN_FRACTION_DIGITS,
    minimumFractionDigits: LOC_PER_DOLLAR_COLUMN_FRACTION_DIGITS,
  });
}

export function formatBytes(bytes: number | null): string {
  return formatBinaryBytesWithDecimalLabels(bytes);
}

export function getStableLocalDateWindowForRange(
  range: DateRange,
  now: Date = new Date()
): { startDate?: string; endDate?: string } {
  if (range === "all") {
    return {};
  }
  const endDate = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
    23,
    59,
    59,
    999
  );
  const startDate = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() - DATE_RANGE_DAYS[range] + 1
  );
  return { startDate: startDate.toISOString(), endDate: endDate.toISOString() };
}

export function getStableDateWindowForRange(
  range: DateRange,
  mode: TimezoneMode = DEFAULT_TIMEZONE_MODE,
  now: Date = new Date()
): { startDate?: string; endDate?: string } {
  if (mode === TimezoneMode.Local) {
    return getStableLocalDateWindowForRange(range, now);
  }
  return getStableUtcDateWindowForRange(range, now);
}

export function formatTokensPerLoc(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) {
    return KPI_NO_VALUE;
  }
  return smallRatioDigits(value) ?? formatNumber(value, true);
}

function smallRatioDigits(value: number): string | null {
  const magnitude = Math.abs(value);
  if (magnitude > 0 && magnitude < LOC_PER_DOLLAR_TWO_DP_FLOOR) {
    return value.toLocaleString("en-US", {
      maximumSignificantDigits: LOC_PER_DOLLAR_SMALL_SIGNIFICANT_DIGITS,
    });
  }
  return null;
}

export function formatTokenCountOrDash(
  value: number | null | undefined
): string {
  return typeof value === "number" && Number.isFinite(value)
    ? formatTokenCount(value)
    : KPI_NO_VALUE;
}

export function formatCostPreciseOrDash(
  value: number | null | undefined
): string {
  return typeof value === "number" && Number.isFinite(value)
    ? formatCostPrecise(value)
    : KPI_NO_VALUE;
}

export function formatElapsedMs(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  if (hours > 0) {
    return `${hours}h ${minutes}m`;
  }
  if (minutes > 0) {
    return `${minutes}m ${seconds}s`;
  }
  return `${seconds}s`;
}

export function isDateRange(value: string | null): value is DateRange {
  return DATE_RANGES.some((range) => range === value);
}
