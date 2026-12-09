"use client";

import type {
  AgentsInsightsResponse,
  DeliveryInsightsResponse,
  InsightsPeriod,
  InsightsScope,
  InsightsSection,
  UtilizationInsightsResponse,
} from "@repo/api/src/types/insights";
import {
  InsightsScope as InsightsScopeValues,
  InsightsSection as InsightsSectionValues,
} from "@repo/api/src/types/insights";
import {
  keepPreviousData,
  type UseQueryResult,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useCallback } from "react";
import { useInsightsDataSource } from "../data/insights-data-source";

const INSIGHTS_QUERY_OPTIONS = {
  refetchInterval: false,
  refetchOnMount: false,
  refetchOnReconnect: false,
  refetchOnWindowFocus: false,
  staleTime: Number.POSITIVE_INFINITY,
} as const;

export const insightsKeys = {
  all: ["insights"] as const,
  section: (
    section: InsightsSection,
    period: InsightsPeriod,
    scope: InsightsScope,
    teamId?: string
  ) => [...insightsKeys.all, section, period, scope, teamId ?? null] as const,
};

export function useDeliveryInsights(
  period: InsightsPeriod,
  scope: InsightsScope,
  teamId?: string,
  enabled = true
): UseQueryResult<DeliveryInsightsResponse> {
  const source = useInsightsDataSource();
  return useQuery({
    queryKey: insightsKeys.section(
      InsightsSectionValues.Delivery,
      period,
      scope,
      teamId
    ),
    queryFn: () => source.getDelivery(period, scope, teamId),
    placeholderData: keepPreviousData,
    ...INSIGHTS_QUERY_OPTIONS,
    enabled: isInsightsQueryEnabled(scope, teamId) && enabled,
  });
}

export function useUtilizationInsights(
  period: InsightsPeriod,
  scope: InsightsScope,
  teamId?: string,
  enabled = true
): UseQueryResult<UtilizationInsightsResponse> {
  const source = useInsightsDataSource();
  return useQuery({
    queryKey: insightsKeys.section(
      InsightsSectionValues.Utilization,
      period,
      scope,
      teamId
    ),
    queryFn: () => source.getUtilization(period, scope, teamId),
    placeholderData: keepPreviousData,
    ...INSIGHTS_QUERY_OPTIONS,
    enabled: isInsightsQueryEnabled(scope, teamId) && enabled,
  });
}

export function useAgentsInsights(
  period: InsightsPeriod,
  scope: InsightsScope,
  teamId?: string,
  enabled = true
): UseQueryResult<AgentsInsightsResponse> {
  const source = useInsightsDataSource();
  return useQuery({
    queryKey: insightsKeys.section(
      InsightsSectionValues.Agents,
      period,
      scope,
      teamId
    ),
    queryFn: () => source.getAgents(period, scope, teamId),
    placeholderData: keepPreviousData,
    ...INSIGHTS_QUERY_OPTIONS,
    enabled: isInsightsQueryEnabled(scope, teamId) && enabled,
  });
}

function isInsightsQueryEnabled(
  scope: InsightsScope,
  teamId: string | undefined
): boolean {
  return scope !== InsightsScopeValues.Team || Boolean(teamId);
}

export function useInsightsSectionRetry(
  period: InsightsPeriod,
  scope: InsightsScope,
  teamId?: string
): (sections: readonly InsightsSection[]) => void {
  const queryClient = useQueryClient();
  return useCallback(
    (sections: readonly InsightsSection[]) => {
      for (const section of sections) {
        queryClient
          .invalidateQueries({
            queryKey: insightsKeys.section(section, period, scope, teamId),
          })
          .catch(() => undefined);
      }
    },
    [queryClient, period, scope, teamId]
  );
}
