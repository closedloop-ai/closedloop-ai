"use client";

import type {
  AgentsInsightsResponse,
  DeliveryInsightsResponse,
  InsightsGitHubProvenance,
  InsightsPeriod,
  InsightsScope,
  InsightsSection,
  InsightsTileAvailabilityMap,
  UtilizationInsightsResponse,
} from "@repo/api/src/types/insights";
import type { SessionMeshInsights } from "@repo/api/src/types/session-mesh";
import type { SessionMeshImpactSummary } from "@repo/api/src/types/session-mesh-impact";
import { createContext, type ReactNode, useContext } from "react";
import type { GitHubConnectTarget } from "../../github/lib/github-connect-target";
import type { InsightsTileAvailability } from "../lib/tile-availability";

export type InsightsDataSource = {
  availableScopes: readonly InsightsScope[];
  availableSections: readonly InsightsSection[];
  availableTeams?: readonly InsightsTeamOption[];
  getTileAvailability?: (
    input: InsightsTileAvailabilityInput
  ) => InsightsTileAvailability;
  githubConnect?: GitHubConnectTarget;
  getDelivery: (
    period: InsightsPeriod,
    scope: InsightsScope,
    teamId?: string
  ) => Promise<DeliveryInsightsResponse>;
  getUtilization: (
    period: InsightsPeriod,
    scope: InsightsScope,
    teamId?: string
  ) => Promise<UtilizationInsightsResponse>;
  getAgents: (
    period: InsightsPeriod,
    scope: InsightsScope,
    teamId?: string
  ) => Promise<AgentsInsightsResponse>;
  getSessionMeshInsights?: (
    scope: "me" | "org",
    period: "7" | "30" | "90" | "all",
    userId?: string
  ) => Promise<SessionMeshInsights>;
  getSessionMeshImpact?: (
    scope: SessionMeshImpactSummary["scope"]["kind"],
    period: InsightsPeriod
  ) => Promise<SessionMeshImpactSummary>;
};

export type InsightsTeamOption = {
  id: string;
  name: string;
};

export type InsightsTileAvailabilityInput = {
  tileId: string;
  section: InsightsSection;
  scope: InsightsScope;
  payloadAvailability?: InsightsTileAvailabilityMap;
  payloadGitHubProvenance?: InsightsGitHubProvenance;
};

const InsightsDataSourceContext = createContext<InsightsDataSource | null>(
  null
);

export function InsightsDataSourceProvider({
  value,
  children,
}: {
  value: InsightsDataSource;
  children: ReactNode;
}) {
  return (
    <InsightsDataSourceContext.Provider value={value}>
      {children}
    </InsightsDataSourceContext.Provider>
  );
}

export function useInsightsDataSource(): InsightsDataSource {
  const source = useContext(InsightsDataSourceContext);
  if (!source) {
    throw new Error(
      "useInsightsDataSource must be used within an InsightsDataSourceProvider"
    );
  }
  return source;
}
