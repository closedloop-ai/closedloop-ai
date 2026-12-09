export const LocalReadFailedRead = {
  UsageAggregate: "usage_aggregate",
  AnalyticsAggregate: "analytics_aggregate",
  ComponentCursorHydrate: "component_cursor_hydrate",
  ComponentCursorRead: "component_cursor_read",
  ComponentRowsLoad: "component_rows_load",
} as const;
export type LocalReadFailedRead =
  (typeof LocalReadFailedRead)[keyof typeof LocalReadFailedRead];

export type LocalReadFailedDiagnostics = {
  read: LocalReadFailedRead;
};
