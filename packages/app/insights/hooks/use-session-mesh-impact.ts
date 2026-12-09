"use client";

import {
  type InsightsPeriod,
  InsightsScope,
} from "@repo/api/src/types/insights";
import { useQuery } from "@tanstack/react-query";
import { useOptionalAuthSnapshot } from "../../shared/auth/use-auth-snapshot";
import { useInsightsDataSource } from "../data/insights-data-source";

export function useSessionMeshImpact(
  scope: InsightsScope,
  period: InsightsPeriod
) {
  const source = useInsightsDataSource();
  const auth = useOptionalAuthSnapshot();
  const read = source.getSessionMeshImpact;
  const supported = scope === InsightsScope.Me || scope === InsightsScope.Org;
  const available = Boolean(
    supported && auth.isLoaded && auth.orgId && auth.userId && read
  );
  const pendingIdentity = supported && !auth.isLoaded && Boolean(read);
  const query = useQuery({
    queryKey: sessionMeshImpactKeys.summary(
      auth.orgId,
      auth.userId,
      scope,
      period
    ),
    queryFn: async () => {
      if (
        available &&
        read &&
        (scope === InsightsScope.Me || scope === InsightsScope.Org)
      ) {
        const report = await read(scope, period);
        if (report.scope.kind !== scope) {
          throw new Error("Session Mesh insights unavailable");
        }
        return report;
      }
      throw new Error("Session Mesh insights unavailable");
    },
    enabled: available,
    staleTime: 30_000,
  });
  return { ...query, available, pendingIdentity };
}

export const sessionMeshImpactKeys = {
  all: ["session-mesh", "impact"] as const,
  summary: (
    organizationId: string | null,
    userId: string | null,
    scope: InsightsScope,
    period: InsightsPeriod
  ) =>
    [
      ...sessionMeshImpactKeys.all,
      organizationId,
      userId,
      scope,
      period,
    ] as const,
};
