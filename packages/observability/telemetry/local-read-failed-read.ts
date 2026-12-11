import { tolerantDesktopTelemetryValue } from "./tolerant-desktop-value";

export const LocalReadFailedRead = {
  UsageAggregate: "usage_aggregate",
  AnalyticsAggregate: "analytics_aggregate",
  ComponentCursorHydrate: "component_cursor_hydrate",
  ComponentCursorRead: "component_cursor_read",
  ComponentRowsLoad: "component_rows_load",
  Unknown: "unknown",
} as const;

export type LocalReadFailedRead =
  (typeof LocalReadFailedRead)[keyof typeof LocalReadFailedRead];

export const LOCAL_READ_FAILED_READ =
  tolerantDesktopTelemetryValue(LocalReadFailedRead);
