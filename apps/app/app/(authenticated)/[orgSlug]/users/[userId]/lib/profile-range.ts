import { getStartIsoForDays } from "@repo/app/shared/lib/format-utils";

export const PROFILE_RANGES = ["30d", "90d", "1y"] as const;

export type ProfileRange = (typeof PROFILE_RANGES)[number];

export const PROFILE_RANGE_LABELS: Record<ProfileRange, string> = {
  "30d": "Last 30 days",
  "90d": "Last 90 days",
  "1y": "Last year",
};

export const PROFILE_RANGE_SHORT_LABELS: Record<ProfileRange, string> = {
  "30d": "30d",
  "90d": "90d",
  "1y": "1y",
};

const PROFILE_RANGE_DAYS: Record<ProfileRange, number> = {
  "30d": 30,
  "90d": 90,
  "1y": 365,
};

export const DEFAULT_PROFILE_RANGE: ProfileRange = "30d";

export function parseProfileRange(value: string | null): ProfileRange {
  return PROFILE_RANGES.includes(value as ProfileRange)
    ? (value as ProfileRange)
    : DEFAULT_PROFILE_RANGE;
}

export function getProfileRangeStartIso(
  range: ProfileRange,
  now: Date = new Date()
): string | undefined {
  return getStartIsoForDays(PROFILE_RANGE_DAYS[range], now);
}
