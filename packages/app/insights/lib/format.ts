import { formatDeltaPct } from "@closedloop-ai/loops-api/insights";
import {
  type KpiFormat,
  KpiFormat as KpiFormatValues,
} from "@repo/api/src/types/insights";
import {
  formatCompact,
  formatCurrencyTileValue,
  KPI_NO_VALUE as SHARED_KPI_NO_VALUE,
} from "@repo/app/shared/lib/format-utils";

export const KPI_NO_VALUE = SHARED_KPI_NO_VALUE;

const MINUTE_MS = 60_000;
const THOUSAND = 1000;
const NUMBER_FORMATTER = new Intl.NumberFormat("en-US", {
  maximumFractionDigits: 1,
});

const METRIC_KEY_FORMAT: Record<string, KpiFormat> = {
  cost: KpiFormatValues.Currency,
  tokens: KpiFormatValues.Tokens,
};

function metricFormat(metricKey: string): KpiFormat {
  return METRIC_KEY_FORMAT[metricKey] ?? KpiFormatValues.Number;
}

export function metricValueFormatter(
  metricKey: string
): (value: number) => string {
  return (value: number) => formatKpiValue(value, metricFormat(metricKey));
}

export function metricAllowsFractions(metricKey: string): boolean {
  return metricFormat(metricKey) === KpiFormatValues.Currency;
}

export function formatKpiValue(
  value: number | null | undefined,
  format: KpiFormat
): string {
  if (value == null || !Number.isFinite(value)) {
    return KPI_NO_VALUE;
  }
  switch (format) {
    case KpiFormatValues.Currency:
      return formatCurrency(value);
    case KpiFormatValues.Percent:
      return `${Math.round(value)}%`;
    case KpiFormatValues.Duration:
      return formatDuration(value);
    case KpiFormatValues.Tokens:
      return formatCompact(value);
    default:
      return formatNumber(value);
  }
}

export function formatKpiTileValue(
  value: number | null | undefined,
  format: KpiFormat
): string {
  if (format !== KpiFormatValues.Currency) {
    return formatKpiValue(value, format);
  }
  return formatCurrencyTileValue(value);
}

export function formatDelta(deltaPct: number | null): string | null {
  return formatDeltaPct(deltaPct);
}

export function formatNumber(value: number): string {
  return NUMBER_FORMATTER.format(value);
}

function formatCurrency(value: number): string {
  if (Math.abs(value) >= THOUSAND) {
    return `$${formatCompact(value)}`;
  }
  return `$${value.toFixed(value < 10 ? 2 : 0)}`;
}

function formatDuration(ms: number): string {
  if (ms <= 0) {
    return "—";
  }
  const totalMinutes = Math.max(1, Math.round(ms / MINUTE_MS));
  if (totalMinutes >= 60) {
    const hours = Math.floor(totalMinutes / 60);
    const minutes = totalMinutes % 60;
    return `${hours}h ${minutes}m`;
  }
  return `${totalMinutes}m`;
}
