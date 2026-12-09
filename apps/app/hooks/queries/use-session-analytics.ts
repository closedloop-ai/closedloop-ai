"use client";

import type {
  InsightsPeriod,
  InsightsScope,
} from "@repo/api/src/types/insights";
import type {
  LostWorkInsightsResponse,
  TokenOpsWasteInsightsResponse,
} from "@repo/api/src/types/session-analytics";
import type { TokenCapitalizationReportResponse } from "@repo/api/src/types/token-capitalization";
import { useApiClient } from "@repo/app/shared/api/use-api-client";
import { resolveBrowserTimeZone } from "@repo/app/shared/lib/browser-time-zone";
import { type UseQueryResult, useQuery } from "@tanstack/react-query";

const SESSION_ANALYTICS_STALE_TIME_MS = 60_000;

export const sessionAnalyticsKeys = {
  all: ["session-analytics"] as const,
  lostWork: (period: InsightsPeriod, scope: InsightsScope) =>
    [...sessionAnalyticsKeys.all, "lost-work", period, scope] as const,
  tokenOpsWaste: (period: InsightsPeriod, scope: InsightsScope) =>
    [...sessionAnalyticsKeys.all, "tokenops-waste", period, scope] as const,
  tokenCapitalization: (period: InsightsPeriod, scope: InsightsScope) =>
    [
      ...sessionAnalyticsKeys.all,
      "token-capitalization",
      period,
      scope,
    ] as const,
};

function analyticsPath(
  section: string,
  period: InsightsPeriod,
  scope: InsightsScope
): string {
  const params = new URLSearchParams({ period, scope });
  const timeZone = resolveBrowserTimeZone();
  if (timeZone) {
    params.set("timeZone", timeZone);
  }
  return `/insights/${section}?${params.toString()}`;
}

export function useLostWorkInsights(
  period: InsightsPeriod,
  scope: InsightsScope,
  enabled = true
): UseQueryResult<LostWorkInsightsResponse> {
  const api = useApiClient();
  return useQuery({
    enabled,
    queryFn: () =>
      api.get<LostWorkInsightsResponse>(
        analyticsPath("lost-work", period, scope)
      ),
    queryKey: sessionAnalyticsKeys.lostWork(period, scope),
    retry: false,
    staleTime: SESSION_ANALYTICS_STALE_TIME_MS,
  });
}

export function useTokenOpsWasteInsights(
  period: InsightsPeriod,
  scope: InsightsScope,
  enabled = true
): UseQueryResult<TokenOpsWasteInsightsResponse> {
  const api = useApiClient();
  return useQuery({
    enabled,
    queryFn: () =>
      api.get<TokenOpsWasteInsightsResponse>(
        analyticsPath("tokenops-waste", period, scope)
      ),
    queryKey: sessionAnalyticsKeys.tokenOpsWaste(period, scope),
    retry: false,
    staleTime: SESSION_ANALYTICS_STALE_TIME_MS,
  });
}

export function useTokenCapitalizationReport(
  period: InsightsPeriod,
  scope: InsightsScope
): UseQueryResult<TokenCapitalizationReportResponse> {
  const api = useApiClient();
  return useQuery({
    queryFn: () =>
      api.get<TokenCapitalizationReportResponse>(
        analyticsPath("token-capitalization", period, scope)
      ),
    queryKey: sessionAnalyticsKeys.tokenCapitalization(period, scope),
    retry: false,
    staleTime: SESSION_ANALYTICS_STALE_TIME_MS,
  });
}
