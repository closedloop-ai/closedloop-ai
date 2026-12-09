import type { InsightsPeriod } from "@repo/api/src/types/insights";
import { TimezoneMode } from "../../shared/lib/date-window-timezone-mode";
import {
  DATE_RANGE_LABELS,
  DATE_RANGES,
  DateRange,
} from "../../shared/lib/format-utils";

export type DashboardDateRange = Exclude<
  DateRange,
  typeof DateRange.Last60Days
>;

export const DASHBOARD_DATE_RANGES: readonly DashboardDateRange[] =
  DATE_RANGES.filter(
    (range): range is DashboardDateRange => range !== DateRange.Last60Days
  );

export const RANGE_TO_PERIOD: Record<DashboardDateRange, InsightsPeriod> = {
  "7d": "7",
  "30d": "30",
  "90d": "90",
  all: "all",
};

export const RUM_VIEW_RANGE_UNTAGGED = "untagged";

export type RumViewRange = InsightsPeriod | typeof RUM_VIEW_RANGE_UNTAGGED;

export function rumPeriodForRange(range: DateRange): RumViewRange {
  return range === DateRange.Last60Days
    ? RUM_VIEW_RANGE_UNTAGGED
    : RANGE_TO_PERIOD[range];
}

export const GROWTH_LABEL: Record<DateRange, string> = {
  "7d": "WoW",
  "30d": "MoM",
  "60d": "vs prior 60d",
  "90d": "QoQ",
  all: "all time",
};

export function dashboardPeriodLabel(range: DateRange): string {
  return range === "all" ? "Last 90 days (max)" : DATE_RANGE_LABELS[range];
}

export const WEB_DASHBOARD_RANGE_SURFACE = "web";

export const INSIGHTS_DASHBOARD_TIMEZONE_MODE: TimezoneMode = TimezoneMode.Utc;
