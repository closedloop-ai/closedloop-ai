import { clampPercent } from "@repo/api/src/utils/math";
import type { SessionLimitSource } from "../types";

export function formatUsedLabel(utilization: number): string | null {
  if (!Number.isFinite(utilization)) {
    return null;
  }
  return `${Math.floor(clampPercent(utilization))}% used`;
}

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

function parseTimestampMs(iso: string | null): number | null {
  if (!iso) {
    return null;
  }
  const ms = new Date(iso).getTime();
  return Number.isNaN(ms) ? null : ms;
}

type RelativeDeltaOptions = {
  subMinute: string;
  wrap: (compact: string) => string;
};

function formatRelativeDelta(
  deltaMs: number,
  { subMinute, wrap }: RelativeDeltaOptions
): string {
  if (deltaMs < MINUTE_MS) {
    return subMinute;
  }
  if (deltaMs < HOUR_MS) {
    return wrap(`${Math.max(1, Math.round(deltaMs / MINUTE_MS))}m`);
  }
  if (deltaMs < DAY_MS) {
    return wrap(`${Math.round(deltaMs / HOUR_MS)}h`);
  }
  return wrap(`${Math.round(deltaMs / DAY_MS)}d`);
}

export function formatResetLabel(
  resetsAt: string | null,
  now: Date = new Date()
): string | null {
  const resetMs = parseTimestampMs(resetsAt);
  if (resetMs === null) {
    return null;
  }
  const deltaMs = resetMs - now.getTime();
  if (deltaMs <= 0) {
    return "now";
  }
  return formatRelativeDelta(deltaMs, {
    subMinute: "in 1m",
    wrap: (compact) => `in ${compact}`,
  });
}

export function formatCreditSummary(
  usedUsd: number | null,
  limitUsd: number | null
): string | null {
  if (usedUsd === null) {
    return null;
  }
  const used = `$${usedUsd.toFixed(2)}`;
  if (limitUsd === null) {
    return `${used} used`;
  }
  return `${used} of $${limitUsd.toFixed(2)}`;
}

export function formatSourceLabel(
  source: SessionLimitSource | null | undefined
): string | null {
  if (source === null || source === undefined) {
    return null;
  }
  switch (source) {
    case "usage_api":
      return "Usage endpoint";
    case "statusline":
      return "Statusline";
    default: {
      const _exhaustive: never = source;
      return _exhaustive;
    }
  }
}

export function formatFetchedAtLabel(
  fetchedAt: string | null,
  now: Date = new Date()
): string | null {
  const fetchedMs = parseTimestampMs(fetchedAt);
  if (fetchedMs === null) {
    return null;
  }
  const deltaMs = now.getTime() - fetchedMs;
  return formatRelativeDelta(deltaMs, {
    subMinute: "just now",
    wrap: (compact) => `${compact} ago`,
  });
}

export function formatAbsoluteDateTime(
  iso: string | null | undefined,
  timeZone?: string
): string | null {
  const ms = parseTimestampMs(iso ?? null);
  if (ms === null) {
    return null;
  }
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone,
  }).format(new Date(ms));
}

export function formatStaleAsOfLabel(
  fetchedAt: string | null | undefined,
  timeZone?: string
): string | null {
  const absolute = formatAbsoluteDateTime(fetchedAt, timeZone);
  return absolute === null ? null : `As of ${absolute}`;
}

export function toDateTimeAttribute(
  iso: string | null | undefined
): string | null {
  const ms = parseTimestampMs(iso ?? null);
  return ms === null ? null : new Date(ms).toISOString();
}
