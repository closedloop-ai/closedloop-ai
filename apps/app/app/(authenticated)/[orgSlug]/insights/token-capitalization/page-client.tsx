"use client";

import type {
  InsightsPeriod,
  InsightsScope,
} from "@repo/api/src/types/insights";
import { ReportDownload } from "@repo/app/insights/components/token-capitalization/report-download";
import {
  type ReportFilters,
  ReportState,
} from "@repo/app/insights/components/token-capitalization/report-model";
import { TokenCapitalizationReport } from "@repo/app/insights/components/token-capitalization/token-capitalization-report";
import {
  toTokenCapitalizationReportData,
  windowedReportFilters,
} from "@repo/app/insights/lib/token-capitalization-report-data";
import { useMemo, useState } from "react";
import { useTokenCapitalizationReport } from "@/hooks/queries/use-session-analytics";
import {
  AnalyticsScopePeriodControls,
  BOUNDED_ANALYTICS_PERIODS,
  DEFAULT_SESSION_ANALYTICS_PERIOD,
  DEFAULT_SESSION_ANALYTICS_SCOPE,
} from "@/lib/analytics/analytics-page-header";

export function TokenCapitalizationPageClient() {
  const [period, setPeriod] = useState<InsightsPeriod>(
    DEFAULT_SESSION_ANALYTICS_PERIOD
  );
  const [scope, setScope] = useState<InsightsScope>(
    DEFAULT_SESSION_ANALYTICS_SCOPE
  );
  const [filters, setFilters] = useState<ReportFilters>(INITIAL_FILTERS);
  const query = useTokenCapitalizationReport(period, scope);
  const response = query.data ?? null;
  const data = useMemo(
    () => (response ? toTokenCapitalizationReportData(response) : null),
    [response]
  );
  const reportFilters = response
    ? windowedReportFilters(filters, response)
    : filters;
  const state = reportState(query.isPending, query.isError, response);

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-background">
      <div className="min-h-0 flex-1 overflow-auto">
        <TokenCapitalizationReport
          data={data}
          exportControl={
            <ReportDownload data={data} filters={reportFilters} state={state} />
          }
          filters={reportFilters}
          onFiltersChange={setFilters}
          state={state}
          windowControl={
            <AnalyticsScopePeriodControls
              onPeriodChange={setPeriod}
              onScopeChange={setScope}
              period={period}
              periods={BOUNDED_ANALYTICS_PERIODS}
              scope={scope}
            />
          }
        />
      </div>
    </div>
  );
}

const INITIAL_FILTERS: ReportFilters = {
  range: "custom",
  team: "all",
  projectId: "all",
  phase: "all",
  treatment: "all",
};

function reportState(
  pending: boolean,
  failed: boolean,
  response: { usage: readonly unknown[] } | null
): ReportState {
  if (pending) {
    return ReportState.Loading;
  }
  if (failed || !response) {
    return ReportState.Unavailable;
  }
  return response.usage.length === 0 ? ReportState.Empty : ReportState.Ready;
}
