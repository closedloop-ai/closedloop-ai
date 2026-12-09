import type {
  AgentsInsightsResponse,
  DeliveryInsightsResponse,
  InsightsPeriod,
  InsightsScope,
  UtilizationInsightsResponse,
} from "@repo/api/src/types/insights";
import type { SessionMeshInsights } from "@repo/api/src/types/session-mesh";
import { sessionMeshImpactSummaryValidator } from "@repo/api/src/types/session-mesh-impact";
import { resolveBrowserTimeZone } from "../../shared/lib/browser-time-zone";
import type { InsightsDataSource } from "./insights-data-source";

export type InsightsReads = Pick<
  InsightsDataSource,
  "getDelivery" | "getUtilization" | "getAgents"
>;

export type SessionMeshInsightsRead = {
  getSessionMeshInsights: (
    scope: "me" | "org",
    period: "7" | "30" | "90" | "all",
    userId?: string
  ) => Promise<SessionMeshInsights>;
} & Required<Pick<InsightsDataSource, "getSessionMeshImpact">>;

type InsightsHttpClient = {
  get<T>(path: string): Promise<T>;
};

export function createHttpInsightsReads(
  api: InsightsHttpClient
): InsightsReads {
  return {
    getDelivery: (period, scope, teamId) =>
      api.get<DeliveryInsightsResponse>(
        insightsPath("delivery", period, scope, teamId)
      ),
    getUtilization: (period, scope, teamId) =>
      api.get<UtilizationInsightsResponse>(
        insightsPath("utilization", period, scope, teamId)
      ),
    getAgents: (period, scope, teamId) =>
      api.get<AgentsInsightsResponse>(
        insightsPath("agents", period, scope, teamId)
      ),
  };
}

export function createHttpSessionMeshInsightsRead(
  api: InsightsHttpClient
): SessionMeshInsightsRead {
  return {
    getSessionMeshImpact: async (scope, period) => {
      const params = new URLSearchParams({ period, scope });
      const response = await api.get<unknown>(
        `/session-mesh/insights/summary?${params}`
      );
      return sessionMeshImpactSummaryValidator.parse(response);
    },
    getSessionMeshInsights: (scope, period, userId) => {
      const params = new URLSearchParams({ period, scope });
      if (scope === "me" && userId) {
        params.set("userId", userId);
      }
      return api.get<SessionMeshInsights>(`/session-mesh/insights?${params}`);
    },
  };
}

export function insightsPath(
  section: string,
  period: InsightsPeriod,
  scope: InsightsScope,
  teamId?: string
): string {
  const params = new URLSearchParams({ period, scope });
  if (teamId) {
    params.set("teamId", teamId);
  }
  const timeZone = resolveBrowserTimeZone();
  if (timeZone) {
    params.set("timeZone", timeZone);
  }
  return `/insights/${section}?${params.toString()}`;
}
