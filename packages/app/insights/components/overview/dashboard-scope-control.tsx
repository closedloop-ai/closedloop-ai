"use client";

import type { InsightsScope } from "@closedloop-ai/loops-api/insights";
import { AnalyticsRangeToggle } from "@repo/design-system/components/ui/analytics-range-toggle";
import {
  DASHBOARD_SCOPE_LABEL,
  SCOPE_TOGGLE_OPTIONS,
} from "./dashboard-scope-copy";

export function DashboardScopeControl({
  available,
  scope,
  onValueChange,
}: {
  available: boolean;
  scope: InsightsScope;
  onValueChange: (value: string) => void;
}) {
  if (!available) {
    return null;
  }
  return (
    <AnalyticsRangeToggle
      label={DASHBOARD_SCOPE_LABEL}
      onValueChange={onValueChange}
      options={SCOPE_TOGGLE_OPTIONS}
      value={scope}
    />
  );
}
