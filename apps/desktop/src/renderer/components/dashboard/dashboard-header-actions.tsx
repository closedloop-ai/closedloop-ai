import type { InsightsScope } from "@closedloop-ai/loops-api/insights";
import { DashboardRefreshingIndicator } from "@repo/app/insights/components/overview/dashboard-refreshing";
import { DashboardScopeControl } from "@repo/app/insights/components/overview/dashboard-scope-control";
import {
  DASHBOARD_DATE_RANGES,
  type DashboardDateRange,
} from "@repo/app/insights/lib/dashboard-range";
import { DateRangeFilter } from "@repo/app/shared/components/date-range-filter";

export function DashboardHeaderActions({
  dateRange,
  onDateRangeChange,
  onScopeChange,
  refreshing,
  scope,
  scopeAvailable,
}: {
  dateRange: DashboardDateRange;
  onDateRangeChange: (value: DashboardDateRange) => void;
  onScopeChange: (value: string) => void;
  refreshing: boolean;
  scope: InsightsScope;
  scopeAvailable: boolean;
}) {
  return (
    <>
      <DashboardRefreshingIndicator refreshing={refreshing} />
      <DateRangeFilter
        onChange={onDateRangeChange}
        ranges={DASHBOARD_DATE_RANGES}
        value={dateRange}
      />
      <DashboardScopeControl
        available={scopeAvailable}
        onValueChange={onScopeChange}
        scope={scope}
      />
    </>
  );
}
