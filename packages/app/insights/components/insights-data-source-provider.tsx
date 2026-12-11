"use client";

import { resolveGitHubDataConnected } from "@repo/api/src/types/github-data-connected";
import type { InsightsGitHubProvenance } from "@repo/api/src/types/insights";
import {
  INSIGHTS_SECTION_OPTIONS,
  InsightsGitHubProvenanceState,
  InsightsScope as InsightsScopeValues,
} from "@repo/api/src/types/insights";
import { useGitHubIntegrationStatus } from "@repo/app/github/hooks/use-github-integration";
import {
  GitHubConnectAction,
  resolveGitHubConnectAction,
} from "@repo/app/github/lib/github-connect-action";
import {
  createHttpInsightsReads,
  createHttpSessionMeshInsightsRead,
} from "@repo/app/insights/data/http-insights-data-source";
import {
  type InsightsDataSource,
  InsightsDataSourceProvider,
} from "@repo/app/insights/data/insights-data-source";
import { insightsKeys } from "@repo/app/insights/hooks/use-insights";
import {
  InsightsGitHubConnectionState,
  resolveInsightsGitHubConnectionState,
  resolveInsightsTileAvailability,
} from "@repo/app/insights/lib/tile-availability";
import { useApiClient } from "@repo/app/shared/api/use-api-client";
import { SESSION_COUNT_SITE } from "@repo/app/shared/counts/session-count-population-reconciliation";
import { useTeams } from "@repo/app/teams/hooks/use-teams";
import { useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useEffect, useMemo, useRef } from "react";

export const DASHBOARD_KPI_TILE_COUNT_SITE =
  SESSION_COUNT_SITE.DashboardKpiTileOrg;

export function WebInsightsDataSourceProvider({
  children,
  githubAuthorizeHref,
  githubConnectHref,
  teamScopes = false,
}: {
  children: ReactNode;
  githubAuthorizeHref?: string;
  githubConnectHref?: string;
  teamScopes?: boolean;
}) {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();
  const teamsQuery = useTeams({ enabled: teamScopes });
  const githubStatusQuery = useGitHubIntegrationStatus();
  const teams = teamsQuery.data;
  const githubConnectionState = resolveInsightsGitHubConnectionState(
    githubStatusQuery.data
  );
  const githubDataConnected = resolveGitHubDataConnected(
    githubStatusQuery.data
  );
  const resolvedGitHubConnectHref = githubAuthorizeHref ?? githubConnectHref;
  const githubConnectAction = resolveGitHubConnectAction({
    status: githubStatusQuery.data,
    authenticated: true,
  });
  const lastObservedGitHubConnected = useRef(githubDataConnected);

  useEffect(() => {
    const connected = resolveGitHubDataConnected(githubStatusQuery.data);
    if (connected === undefined) {
      return;
    }
    if (lastObservedGitHubConnected.current === undefined) {
      lastObservedGitHubConnected.current = connected;
      return;
    }
    if (lastObservedGitHubConnected.current === connected) {
      return;
    }
    lastObservedGitHubConnected.current = connected;
    queryClient.invalidateQueries({ queryKey: insightsKeys.all });
  }, [githubStatusQuery.data, queryClient]);

  const reads = useMemo(() => createHttpInsightsReads(apiClient), [apiClient]);
  const sessionMeshRead = useMemo(
    () => createHttpSessionMeshInsightsRead(apiClient),
    [apiClient]
  );
  const source = useMemo<InsightsDataSource>(
    () => ({
      availableScopes:
        teams && teams.length > 0
          ? [
              InsightsScopeValues.Me,
              InsightsScopeValues.Org,
              InsightsScopeValues.Team,
            ]
          : [InsightsScopeValues.Me, InsightsScopeValues.Org],
      availableSections: INSIGHTS_SECTION_OPTIONS,
      availableTeams: teams?.map((team) => ({ id: team.id, name: team.name })),
      githubConnect: resolvedGitHubConnectHref
        ? {
            action: githubConnectAction ?? GitHubConnectAction.Connect,
            href: resolvedGitHubConnectHref,
          }
        : undefined,
      getTileAvailability: ({
        tileId,
        section,
        scope,
        payloadAvailability,
        payloadGitHubProvenance,
      }) =>
        resolveInsightsTileAvailability({
          tileId,
          section,
          scope,
          connectionState: resolveCloudGitHubConnectionState({
            connectionState: githubConnectionState,
            payloadGitHubProvenance,
          }),
          payloadAvailability,
        }),
      ...reads,
      ...sessionMeshRead,
    }),
    [
      reads,
      sessionMeshRead,
      teams,
      githubConnectAction,
      resolvedGitHubConnectHref,
      githubConnectionState,
    ]
  );

  return (
    <InsightsDataSourceProvider value={source}>
      {children}
    </InsightsDataSourceProvider>
  );
}

function resolveCloudGitHubConnectionState({
  connectionState,
  payloadGitHubProvenance,
}: {
  connectionState: InsightsGitHubConnectionState;
  payloadGitHubProvenance: InsightsGitHubProvenance | undefined;
}): InsightsGitHubConnectionState {
  if (
    connectionState === InsightsGitHubConnectionState.Disconnected ||
    payloadGitHubProvenance?.state ===
      InsightsGitHubProvenanceState.Disconnected
  ) {
    return InsightsGitHubConnectionState.Disconnected;
  }
  if (payloadGitHubProvenance?.state === InsightsGitHubProvenanceState.Active) {
    return InsightsGitHubConnectionState.Connected;
  }
  return InsightsGitHubConnectionState.Unknown;
}
