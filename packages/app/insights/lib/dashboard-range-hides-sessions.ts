import type { UtilizationInsightsResponse } from "@repo/api/src/types/insights";
import { DateRange } from "../../shared/lib/format-utils";
import type { DashboardDateRange } from "./dashboard-range";
import { InsightsKpiKey } from "./kpi-polarity";

export function dashboardRangeHidesSessions({
  dateRange,
  windowSessionCount,
  hasSessionsOutsideWindow,
}: {
  dateRange: DashboardDateRange;
  windowSessionCount: number | null;
  hasSessionsOutsideWindow: boolean;
}): boolean {
  return (
    dateRange !== DateRange.AllTime &&
    windowSessionCount === 0 &&
    hasSessionsOutsideWindow
  );
}

export function utilizationWindowSessionCount(
  utilization: UtilizationInsightsResponse | undefined,
  isPlaceholderData: boolean
): number | null {
  if (!utilization || isPlaceholderData) {
    return null;
  }
  const sessionsKpi = utilization.kpis?.find(
    (kpi) => kpi.key === InsightsKpiKey.Sessions
  );
  return sessionsKpi?.value ?? null;
}
