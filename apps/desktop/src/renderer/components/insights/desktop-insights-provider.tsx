import type {
  AgentsInsightsResponse,
  DeliveryInsightsResponse,
  InsightsPeriod,
  UtilizationInsightsResponse,
} from "@closedloop-ai/loops-api/insights";
import {
  InsightsScope,
  InsightsSection,
} from "@closedloop-ai/loops-api/insights";
import type { GitHubIntegrationStatus } from "@repo/api/src/types/github";
import {
  type InsightsGitHubProvenance,
  InsightsGitHubProvenanceState,
  type InsightsTileAvailabilityMap,
} from "@repo/api/src/types/insights";
import { githubKeys } from "@repo/app/github/hooks/use-github-integration";
import { resolveGitHubConnectAction } from "@repo/app/github/lib/github-connect-action";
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
  InsightsTileSourceKind,
  resolveInsightsGitHubConnectionState,
  resolveInsightsTileAvailability,
} from "@repo/app/insights/lib/tile-availability";
import { useApiClient } from "@repo/app/shared/api/use-api-client";
import { SESSION_COUNT_SITE } from "@repo/app/shared/counts/session-count-population-reconciliation";
import { useQueryClient } from "@tanstack/react-query";
import {
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { DesktopAppCoreMode } from "../../shared-agent-sessions/desktop-app-core-mode";
import { useDesktopAppCoreMode } from "../../shared-agent-sessions/desktop-app-core-provider";
import { useDesktopAuth } from "../../shared-agent-sessions/desktop-auth-provider";
import {
  isDesktopAuthSettled,
  isDesktopAuthSignedOut,
} from "../../shared-agent-sessions/desktop-auth-signed-out";
import { DesktopConnectStatus } from "../../shared-branches/desktop-connect-status";
import { readDesktopGitHubIntegrationStatus } from "../../shared-branches/desktop-github-integration-status";
import {
  DesktopGitHubConnectState,
  useDesktopGitHubConnect,
} from "../branches/use-desktop-github-connect";
import {
  needsLocalActivityHeatmap,
  overlayLocalActivityHeatmap,
} from "./overlay-local-activity-heatmap";
import { overlayLocalAutonomyTrend } from "./overlay-local-autonomy-trend";

export const DASHBOARD_KPI_TILE_COUNT_SITE =
  SESSION_COUNT_SITE.DashboardKpiTileThisDevice;

export function DesktopInsightsProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const apiClient = useApiClient();
  const mode = useDesktopAppCoreMode();
  const isCloud = mode === DesktopAppCoreMode.Cloud;
  const cloudReads = useMemo(
    () => createHttpInsightsReads(apiClient),
    [apiClient]
  );
  const cloudSessionMeshRead = useMemo(
    () => createHttpSessionMeshInsightsRead(apiClient),
    [apiClient]
  );
  const [githubStatus, setGithubStatus] =
    useState<GitHubIntegrationStatus | null>(null);
  const { state: authState } = useDesktopAuth();
  const nextGitHubRefreshSequenceRef = useRef(0);
  const lastAppliedGitHubRefreshSequenceRef = useRef(0);
  const lastAppliedGitHubConnectionStateRef =
    useRef<InsightsGitHubConnectionState | null>(null);
  const refreshGitHubConnectionState = useCallback(async () => {
    nextGitHubRefreshSequenceRef.current += 1;
    const sequence = nextGitHubRefreshSequenceRef.current;
    const status = await readDesktopGitHubIntegrationStatus();
    if (status === null) {
      return;
    }
    if (sequence < lastAppliedGitHubRefreshSequenceRef.current) {
      return;
    }
    lastAppliedGitHubRefreshSequenceRef.current = sequence;
    setGithubStatus(status);
    const nextConnectionState = resolveInsightsGitHubConnectionState(status);
    const previousConnectionState = lastAppliedGitHubConnectionStateRef.current;
    lastAppliedGitHubConnectionStateRef.current = nextConnectionState;
    if (
      previousConnectionState &&
      previousConnectionState !== nextConnectionState
    ) {
      queryClient
        .invalidateQueries({ queryKey: githubKeys.all })
        .catch(() => undefined);
      queryClient
        .invalidateQueries({ queryKey: insightsKeys.all })
        .catch(() => undefined);
    }
  }, [queryClient]);
  const connectInvalidateKeys = useMemo(() => [insightsKeys.all], []);
  const authenticated = !isDesktopAuthSignedOut(authState.status);
  const githubConnectAction = resolveGitHubConnectAction({
    authenticated,
    status: githubStatus,
  });
  const effectiveGitHubConnectionState = resolveInsightsGitHubConnectionState(
    githubStatus,
    authenticated,
    isDesktopAuthSettled(authState.status)
  );
  const { connectState, connectGitHub, connectTarget } =
    useDesktopGitHubConnect({
      connectAction: githubConnectAction,
      invalidateQueryKeys: connectInvalidateKeys,
      returnTo: "/insights",
    });
  const handleConnectGitHub = useCallback(async () => {
    await connectGitHub();
    refreshGitHubConnectionState().catch(() => undefined);
  }, [connectGitHub, refreshGitHubConnectionState]);

  useEffect(() => {
    refreshGitHubConnectionState().catch(() => undefined);
  }, [refreshGitHubConnectionState]);

  useEffect(() => {
    const refreshIfVisible = () => {
      if (isDocumentHidden()) {
        return;
      }
      refreshGitHubConnectionState().catch(() => undefined);
    };
    globalThis.addEventListener("focus", refreshIfVisible);
    document.addEventListener("visibilitychange", refreshIfVisible);
    return () => {
      globalThis.removeEventListener("focus", refreshIfVisible);
      document.removeEventListener("visibilitychange", refreshIfVisible);
    };
  }, [refreshGitHubConnectionState]);

  const source = useMemo<InsightsDataSource>(
    () => ({
      availableScopes: isCloud
        ? [InsightsScope.Me, InsightsScope.Org]
        : [InsightsScope.Me],
      availableSections: [
        InsightsSection.Delivery,
        InsightsSection.Utilization,
        InsightsSection.Agents,
      ],
      githubConnect: {
        action: connectTarget.action,
        onConnect: handleConnectGitHub,
      },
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
          connectionState: resolveTileGitHubConnectionState({
            githubConnectionState: effectiveGitHubConnectionState,
            payloadAvailability,
            payloadGitHubProvenance,
            scope,
          }),
          payloadAvailability,
          sourceKind: isCloud
            ? InsightsTileSourceKind.Cloud
            : InsightsTileSourceKind.Local,
        }),
      getDelivery: (period, scope, teamId) =>
        isCloud
          ? cloudReads.getDelivery(period, scope, teamId)
          : (window.desktopApi.db.getInsights(
              InsightsSection.Delivery,
              period,
              scope
            ) as Promise<DeliveryInsightsResponse>),
      getUtilization: (period, scope, teamId) =>
        isCloud
          ? readCloudSectionWithLocalOverlay(
              InsightsSection.Utilization,
              cloudReads.getUtilization(period, scope, teamId),
              period,
              scope,
              overlayLocalActivityHeatmap,
              needsLocalActivityHeatmap
            )
          : (window.desktopApi.db.getInsights(
              InsightsSection.Utilization,
              period,
              scope
            ) as Promise<UtilizationInsightsResponse>),
      getAgents: (period: InsightsPeriod, scope, teamId) =>
        isCloud
          ? readCloudSectionWithLocalOverlay(
              InsightsSection.Agents,
              cloudReads.getAgents(period, scope, teamId),
              period,
              scope,
              overlayLocalAutonomyTrend
            )
          : (window.desktopApi.db.getInsights(
              InsightsSection.Agents,
              period,
              scope
            ) as Promise<AgentsInsightsResponse>),
      ...(isCloud ? cloudSessionMeshRead : {}),
    }),
    [
      connectTarget.action,
      effectiveGitHubConnectionState,
      handleConnectGitHub,
      isCloud,
      cloudReads,
      cloudSessionMeshRead,
    ]
  );

  return (
    <InsightsDataSourceProvider value={source}>
      {connectState === DesktopGitHubConnectState.Idle ? null : (
        <div className="px-4 pt-3">
          <DesktopConnectStatus state={connectState} variant="list" />
        </div>
      )}
      {children}
    </InsightsDataSourceProvider>
  );
}

async function readCloudSectionWithLocalOverlay<
  TResponse extends AgentsInsightsResponse | UtilizationInsightsResponse,
>(
  section: InsightsSection,
  cloudPromise: Promise<TResponse>,
  period: InsightsPeriod,
  scope: InsightsScope,
  overlayFn: (cloud: TResponse, local: TResponse | undefined) => TResponse,
  needsLocal?: (cloud: TResponse) => boolean
): Promise<TResponse> {
  if (scope !== InsightsScope.Me) {
    return await cloudPromise;
  }
  if (!needsLocal) {
    const [cloud, local] = await Promise.all([
      cloudPromise,
      readLocalSection<TResponse>(section, period, scope),
    ]);
    return overlayFn(cloud, local);
  }
  const cloud = await cloudPromise;
  if (!needsLocal(cloud)) {
    return cloud;
  }
  return overlayFn(
    cloud,
    await readLocalSection<TResponse>(section, period, scope)
  );
}

const LOCAL_OVERLAY_READ_TIMEOUT_MS = 4000;

async function readLocalSection<TResponse>(
  section: InsightsSection,
  period: InsightsPeriod,
  scope: InsightsScope
): Promise<TResponse | undefined> {
  const read = (
    window.desktopApi.db.getInsights(
      section,
      period,
      scope
    ) as Promise<TResponse>
  ).catch(() => undefined);
  let deadline: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      read,
      new Promise<undefined>((resolve) => {
        deadline = setTimeout(
          () => resolve(undefined),
          LOCAL_OVERLAY_READ_TIMEOUT_MS
        );
      }),
    ]);
  } finally {
    clearTimeout(deadline);
  }
}

function isDocumentHidden(): boolean {
  return document.hidden === true;
}

function resolveTileGitHubConnectionState({
  githubConnectionState,
  payloadAvailability,
  payloadGitHubProvenance,
  scope,
}: {
  githubConnectionState: InsightsGitHubConnectionState;
  payloadAvailability: InsightsTileAvailabilityMap | undefined;
  payloadGitHubProvenance: InsightsGitHubProvenance | undefined;
  scope: InsightsScope;
}): InsightsGitHubConnectionState {
  if (scope !== InsightsScope.Org) {
    return githubConnectionState;
  }
  if (githubConnectionState === InsightsGitHubConnectionState.Disconnected) {
    return InsightsGitHubConnectionState.Disconnected;
  }
  if (
    payloadAvailability &&
    payloadGitHubProvenance?.state === InsightsGitHubProvenanceState.Active
  ) {
    return InsightsGitHubConnectionState.Connected;
  }
  return InsightsGitHubConnectionState.Disconnected;
}
