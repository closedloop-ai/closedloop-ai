import { Button } from "@closedloop-ai/design-system/components/ui/button";
import { InsightsSection } from "@closedloop-ai/loops-api/insights";
import { InsightsPeriod, InsightsScope } from "@repo/api/src/types/insights";
import { OnboardingHost } from "@repo/api/src/types/onboarding-phase";
import { SyncedSessionsTable } from "@repo/app/agents/components/sessions/synced-sessions-table";
import { useAgentSessions } from "@repo/app/agents/hooks/use-agent-sessions";
import { AiImpactSlot } from "@repo/app/insights/components/overview/ai-impact-slot";
import { DashboardEmptySurface } from "@repo/app/insights/components/overview/dashboard-empty-surface";
import { DashboardRangeEmptyBody } from "@repo/app/insights/components/overview/dashboard-range-empty-body";
import { useDashboardRefreshing } from "@repo/app/insights/components/overview/dashboard-refreshing";
import {
  isRowLoading,
  isRowStale,
  recentSessionsAnchorRow,
  visibleDashboardRows,
} from "@repo/app/insights/components/overview/dashboard-row-sections";
import { DashboardRowContent } from "@repo/app/insights/components/overview/dashboard-rows";
import { DashboardRowSkeleton } from "@repo/app/insights/components/overview/dashboard-skeletons";
import { DashboardRowTour } from "@repo/app/insights/components/overview/dashboard-tiles";
import {
  DashboardTourAnchor,
  ROW_TOUR_ANCHORS,
} from "@repo/app/insights/components/overview/dashboard-tour-anchors";
import {
  DESKTOP_PARSING_SESSIONS_DESCRIPTION,
  DESKTOP_RECENT_SESSIONS_DESCRIPTION,
  DESKTOP_RECENT_SESSIONS_TITLE,
  DESKTOP_SYNCED_SESSIONS_DESCRIPTION,
  DESKTOP_SYNCED_SESSIONS_TITLE,
} from "@repo/app/insights/components/overview/recent-sessions-copy";
import { SessionMeshImpactRow } from "@repo/app/insights/components/overview/session-mesh-impact-row";
import { useDashboardScope } from "@repo/app/insights/components/overview/use-dashboard-scope";
import type { InsightsSectionData } from "@repo/app/insights/components/tile-content";
import { useInsightsDataSource } from "@repo/app/insights/data/insights-data-source";
import { useDashboardRange } from "@repo/app/insights/hooks/use-dashboard-range";
import {
  insightsKeys,
  useAgentsInsights,
  useDeliveryInsights,
  useUtilizationInsights,
} from "@repo/app/insights/hooks/use-insights";
import {
  DASHBOARD_PAGE_DESCRIPTION,
  DASHBOARD_PAGE_TITLE,
} from "@repo/app/insights/lib/dashboard-header-copy";
import { getSectionGitHubProvenance } from "@repo/app/insights/lib/github-provenance";
import {
  type InsightsTileAvailability,
  resolveMissingSourceTileAvailability,
} from "@repo/app/insights/lib/tile-availability";
import type { TileDescriptor } from "@repo/app/insights/lib/tile-catalog";
import { Tour } from "@repo/app/onboarding/components/dashboard-tour/dashboard-tour";
import { TourCloseReason } from "@repo/app/onboarding/components/dashboard-tour/dashboard-tour-types";
import { resolveDashboardTourSteps } from "@repo/app/onboarding/components/dashboard-tour/resolve-dashboard-tour-steps";
import { useGuidedDashboardTour } from "@repo/app/onboarding/hooks/use-guided-dashboard-tour";
import {
  DashboardTourOutcome,
  DashboardTourStanding,
  dashboardTourOutcome,
} from "@repo/app/onboarding/lib/dashboard-tour-completion";
import { usePrefersReducedMotion } from "@repo/app/shared/hooks/use-prefers-reduced-motion";
import { DateRange } from "@repo/app/shared/lib/format-utils";
import { useQueryClient } from "@tanstack/react-query";
import { RefreshCwIcon } from "lucide-react";
import {
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { BOOT_IMPORT_STORE_POLL_MS } from "../../hooks/boot-import-store-poll";
import { DesktopAppCoreMode } from "../../shared-agent-sessions/desktop-app-core-mode";
import { useDesktopAppCoreMode } from "../../shared-agent-sessions/desktop-app-core-provider";
import { useDesktopAuth } from "../../shared-agent-sessions/desktop-auth-provider";
import { desktopSessionDetailHref } from "../../shared-agent-sessions/session-hrefs";
import { DashboardCard, PageShell } from "../layout/page-shell";
import { useBlockingOnboardingModalOpen } from "../onboarding/blocking-onboarding-modal-store";
import { tourCompleteLabel } from "../onboarding/use-guest-onboarding";
import { useRequestGuestAccount } from "../onboarding/use-request-guest-account";
import { DashboardHeaderActions } from "./dashboard-header-actions";
import { DashboardLoading } from "./dashboard-loading";
import {
  useLocalWindowSessionVerdict,
  useViewerSessionHistory,
} from "./dashboard-range-verdict";
import {
  DesktopDashboardContent,
  resolveDashboardState,
  useBackfillSettleDetection,
  useDashboardSessionSource,
  useSessionsCountFresh,
} from "./dashboard-state";
import {
  dashboardOnboardedStorageKey,
  dashboardTourSeenStorageKey,
  readFlag,
  writeFlag,
} from "./dashboard-storage-keys";
import { DashboardSyncOffBody } from "./dashboard-sync-off-body";
import { useSyncOffHidesLocalSessions } from "./dashboard-sync-off-verdict";
import {
  DashboardTourRecord,
  readDashboardTourRecord,
} from "./tour/guest-tour-record";
import { isDashboardTourStepReady } from "./tour/tour-step-readiness";
import {
  isDesktopAuthHandoffPending,
  useTourArming,
} from "./tour/use-tour-arming";

const RECENT_SESSIONS_LIMIT = 8;

const DASHBOARD_RANGE_SURFACE = "desktop";

const REVEAL_DURATION_MS = 3600;

const REVEAL_AT: Record<
  DashboardRowTour | typeof DashboardTourAnchor.Sessions,
  number
> = {
  stats: 2,
  activity: 24,
  sessions: 42,
  models: 58,
  autonomy: 70,
  frustration: 76,
  prs: 82,
  distribution: 92,
};

export function FirstLaunchDashboard() {
  const source = useInsightsDataSource();

  const readsCloud = useDesktopAppCoreMode() === DesktopAppCoreMode.Cloud;

  const { scope, orgScopeAvailable, setScope } = useDashboardScope(
    source.availableScopes
  );
  const prefersReduced = usePrefersReducedMotion();
  const [firstLaunch] = useState(() => !readFlag(dashboardOnboardedStorageKey));
  const motion = firstLaunch && !prefersReduced;

  const requestAccount = useRequestGuestAccount();

  const [tick, setTick] = useState(motion ? 0 : 100);
  const [tourActive, setTourActive] = useState(false);

  const completedRef = useRef(false);

  const {
    dateRange,
    setDateRange,
    period,
    periodLabel,
    deltaLabel,
    isPending: isRangePending,
  } = useDashboardRange(DASHBOARD_RANGE_SURFACE);

  const [settled, setSettled] = useState(false);
  const sessionsQuery = useAgentSessions(
    { limit: RECENT_SESSIONS_LIMIT },
    { refetchInterval: settled ? false : BOOT_IMPORT_STORE_POLL_MS }
  );
  const sessionsTotal = sessionsQuery.data?.total ?? 0;

  const sessionSource = useDashboardSessionSource();
  const sessionsCountFresh = useSessionsCountFresh({
    sessionSourceReady: sessionSource.ready,
    sessionsDataLoaded: sessionsQuery.data !== undefined,
    dataUpdatedAt: sessionsQuery.dataUpdatedAt,
  });

  useBackfillSettleDetection({
    sessionsTotal,
    isLoading: sessionsQuery.isLoading,
    dataUpdatedAt: sessionsQuery.dataUpdatedAt,
    sessionSourceReady: sessionSource.ready,
    settled,
    setSettled,
  });

  const insightsEnabled = !isRangePending;
  const delivery = useDeliveryInsights(
    period,
    scope,
    undefined,
    insightsEnabled
  );
  const utilization = useUtilizationInsights(
    period,
    scope,
    undefined,
    insightsEnabled
  );
  const agents = useAgentsInsights(period, scope, undefined, insightsEnabled);

  const analyticsLoaded =
    delivery.isSuccess && utilization.isSuccess && agents.isSuccess;

  const { analyticsError, retrying, handleRetry } = useInsightsErrorRecovery(
    delivery,
    utilization,
    agents
  );

  const sections = useMemo<InsightsSectionData>(
    () => ({
      [InsightsSection.Delivery]: delivery.data,
      [InsightsSection.Utilization]: utilization.data,
      [InsightsSection.Agents]: agents.data,
    }),
    [agents.data, delivery.data, utilization.data]
  );
  const sectionLoading = {
    [InsightsSection.Delivery]: !delivery.isSuccess,
    [InsightsSection.Utilization]: !utilization.isSuccess,
    [InsightsSection.Agents]: !agents.isSuccess,
  };

  const sectionFailed = {
    [InsightsSection.Delivery]: delivery.isError,
    [InsightsSection.Utilization]: utilization.isError,
    [InsightsSection.Agents]: agents.isError,
  };

  const sectionStale = {
    [InsightsSection.Delivery]: delivery.isPlaceholderData,
    [InsightsSection.Utilization]: utilization.isPlaceholderData,
    [InsightsSection.Agents]: agents.isPlaceholderData,
  };

  const refreshing = useSectionRefreshing(
    `${period}:${scope}`,
    delivery,
    utilization,
    agents
  );
  const sourceGetTileAvailability = source.getTileAvailability;
  const getTileAvailability = useCallback(
    (tile: TileDescriptor) => {
      if (!sourceGetTileAvailability) {
        return resolveMissingSourceTileAvailability({
          tileId: tile.id,
          section: tile.section,
        });
      }

      const sectionData = sections[tile.section];
      return sourceGetTileAvailability({
        tileId: tile.id,
        section: tile.section,
        scope,
        payloadAvailability: sectionData?.tileAvailability,
        payloadGitHubProvenance: getSectionGitHubProvenance(sectionData),
      });
    },
    [sourceGetTileAvailability, scope, sections]
  );

  const recentItems = sessionsQuery.data?.items ?? [];

  useEffect(() => {
    if (!motion) {
      setTick(100);
      return;
    }
    const start = Date.now();
    const interval = window.setInterval(() => {
      const next = Math.min(
        100,
        ((Date.now() - start) / REVEAL_DURATION_MS) * 100
      );
      setTick(next);
      if (next >= 100) {
        window.clearInterval(interval);
      }
    }, 40);
    return () => window.clearInterval(interval);
  }, [motion]);

  const localVerdict = useLocalWindowSessionVerdict({
    enabled:
      !(readsCloud || sessionSource.importInProgress) &&
      dateRange !== DateRange.AllTime,
    period,
    readAllTime: () => source.getUtilization(InsightsPeriod.All, scope),
    sessionsTotal,
    utilization,
  });
  const windowSessionCount = localVerdict.windowSessionCount;
  const viewerHasSessions = useViewerSessionHistory({
    enabled:
      readsCloud && dateRange !== DateRange.AllTime && windowSessionCount === 0,
    localHasSessions:
      localVerdict.hasSessionsOutsideWindow ?? sessionsTotal > 0,
    readsCloud,
    scope,
  });
  const { state: desktopAuthState } = useDesktopAuth();
  const syncOffHidesLocalSessions = useSyncOffHidesLocalSessions({
    enabled:
      readsCloud &&
      scope === InsightsScope.Me &&
      dateRange !== DateRange.AllTime &&
      windowSessionCount === 0,
    dateRange,
    userId: desktopAuthState.userId,
    localStatus: sessionSource.localStatus,
  });
  const {
    sessionsFailed,
    analyzing: resolving,
    content,
  } = resolveDashboardState({
    analyticsLoaded,
    analyticsError,
    sessionsError: sessionsQuery.isError,
    sessionSourceUnavailable: sessionSource.unavailable,
    sessionImportActive: sessionSource.importInProgress,
    retrying,
    sessionsCountFresh,
    sessionsTotal,
    dateRange,
    windowSessionCount,
    viewerHasSessions,
    syncOffHidesLocalSessions,
  });

  const [localTourSeen, setLocalTourSeen] = useState(
    () => readDashboardTourRecord() === DashboardTourRecord.Dismissed
  );
  const { deferTour, finishTour, tourStanding } = useGuidedDashboardTour({
    analysisStarted: true,
    host: OnboardingHost.Desktop,
    localSeen: localTourSeen,
  });

  const runHasAnchoredBeat = content === DesktopDashboardContent.Ready;

  const isTourStepReady = (anchor: DashboardTourAnchor) =>
    isDashboardTourStepReady(anchor, {
      sectionFailed,
      sectionLoading,
      sessionsLoading: sessionsQuery.isLoading,
    });

  const blockingModalOpen = useBlockingOnboardingModalOpen();

  const handoffPending = isDesktopAuthHandoffPending(desktopAuthState.status);

  const isShown = (
    tour: DashboardRowTour | typeof DashboardTourAnchor.Sessions
  ) =>
    !motion ||
    (tourStanding === DashboardTourStanding.Owed && runHasAnchoredBeat) ||
    tick >= REVEAL_AT[tour];

  useTourArming({
    blockingModalOpen,
    handoffPending,

    hasRenderedAnchor: isShown(FIRST_REVEALED_ROW),
    firstBeatReady: isTourStepReady(DashboardTourAnchor.Stats),
    runHasAnchoredBeat,
    firstLaunch,
    tourStanding,
    content,
    deferTour,
    completedRef,
    setTourActive,
  });

  const revealPending = motion && tick < 100;

  const analyzing = resolving || revealPending;
  const closeTour = (reason: TourCloseReason) => {
    setTourActive(false);

    if (
      !runHasAnchoredBeat ||
      dashboardTourOutcome(reason) === DashboardTourOutcome.Unshown
    ) {
      deferTour();
      return;
    }
    writeFlag(dashboardTourSeenStorageKey);

    setLocalTourSeen(true);

    finishTour();

    if (reason === TourCloseReason.Skip) {
      return;
    }

    requestAccount?.();
  };

  return (
    <PageShell
      actions={
        <DashboardHeaderActions
          dateRange={dateRange}
          onDateRangeChange={setDateRange}
          onScopeChange={setScope}
          refreshing={refreshing}
          scope={scope}
          scopeAvailable={orgScopeAvailable}
        />
      }
      description={DASHBOARD_PAGE_DESCRIPTION}
      fullWidth
      title={DASHBOARD_PAGE_TITLE}
    >
      <DashboardBody
        agents={agents}
        analyzing={analyzing}
        content={content}
        deltaLabel={deltaLabel}
        getTileAvailability={getTileAvailability}
        handleRetry={handleRetry}
        isShown={isShown}
        motion={motion}
        onShowAllTime={() => setDateRange(DateRange.AllTime)}
        period={period}
        periodLabel={periodLabel}
        readsCloud={readsCloud}
        recentItems={recentItems}
        scope={scope}
        sectionFailed={sectionFailed}
        sectionLoading={sectionLoading}
        sectionStale={sectionStale}
        sections={sections}
        sessionsFailed={sessionsFailed}
        sessionsLoading={sessionsQuery.isLoading}
        source={source}
        utilization={utilization}
      />
      {content === DesktopDashboardContent.Ready ? null : (
        <SessionMeshImpactRow period={period} scope={scope} />
      )}

      {}
      <div
        className="pointer-events-none fixed inset-0"
        style={{ zIndex: DASHBOARD_TOUR_LAYER_Z }}
      >
        <Tour
          active={tourActive && !blockingModalOpen}
          completeLabel={tourCompleteLabel(requestAccount !== undefined)}
          isStepReady={isTourStepReady}
          onClose={closeTour}
          resolveSteps={resolveDashboardTourSteps}
        />
      </div>
    </PageShell>
  );
}

function DashboardError({ onRetry }: { onRetry: () => void }) {
  return (
    <div className="flex min-h-[360px] flex-col items-center justify-center gap-4 rounded-xl border border-border/70 border-dashed bg-card p-8">
      <p className="text-center text-[var(--muted-foreground)] text-sm">
        Dashboard metrics are temporarily unavailable.
      </p>
      <Button onClick={onRetry} size="sm" type="button" variant="outline">
        <RefreshCwIcon className="size-3.5" />
        Retry
      </Button>
    </div>
  );
}

function DashboardBody({
  content,
  handleRetry,
  onShowAllTime,
  motion,
  isShown,
  agents,
  deltaLabel,
  periodLabel,
  period,
  scope,
  getTileAvailability,
  source,
  utilization,
  sections,
  sessionsFailed,
  sessionsLoading,
  readsCloud,
  recentItems,
  analyzing,
  sectionLoading,
  sectionFailed,
  sectionStale,
}: {
  content: DesktopDashboardContent;
  handleRetry: () => void;

  onShowAllTime: () => void;
  motion: boolean;
  isShown: (
    tour: DashboardRowTour | typeof DashboardTourAnchor.Sessions
  ) => boolean;
  agents: ReturnType<typeof useAgentsInsights>;
  deltaLabel: string;
  periodLabel: string;
  period: InsightsPeriod;
  scope: InsightsScope;
  getTileAvailability: (tile: TileDescriptor) => InsightsTileAvailability;
  source: ReturnType<typeof useInsightsDataSource>;
  utilization: ReturnType<typeof useUtilizationInsights>;
  sections: InsightsSectionData;

  sessionsFailed: boolean;
  sessionsLoading: boolean;

  readsCloud: boolean;
  recentItems: Parameters<typeof SyncedSessionsTable>[0]["items"];
  analyzing: boolean;
  sectionLoading: Record<InsightsSection, boolean>;

  sectionFailed: Record<InsightsSection, boolean>;

  sectionStale: Record<InsightsSection, boolean>;
}) {
  if (content === DesktopDashboardContent.Loading) {
    return <DashboardLoading />;
  }
  if (content === DesktopDashboardContent.Error) {
    return <DashboardError onRetry={handleRetry} />;
  }
  if (content === DesktopDashboardContent.Empty) {
    return (
      <DashboardEmptySurface
        getTileAvailability={getTileAvailability}
        githubConnect={source.githubConnect}
        readsCloud={readsCloud}
      />
    );
  }
  if (content === DesktopDashboardContent.RangeHidden) {
    return <DashboardRangeEmptyBody onShowAllTime={onShowAllTime} />;
  }
  if (content === DesktopDashboardContent.SyncOff) {
    return <DashboardSyncOffBody />;
  }
  const visibleRows = visibleDashboardRows({
    sections,
    sectionLoading,
  });
  const recentSessionsAnchor = recentSessionsAnchorRow(visibleRows);
  return (
    <div className="flex flex-col gap-5">
      {visibleRows.map((row) => (
        <Reveal
          delay={0}
          key={row.tour}
          motion={motion}
          show={isShown(row.tour)}
        >
          <div data-tour={ROW_TOUR_ANCHORS[row.tour]}>
            {isRowLoading(row, sectionLoading) ? (
              <DashboardRowSkeleton row={row} />
            ) : (
              <DashboardRowContent
                autonomySeries={agents.data?.charts.autonomyTrend}
                deltaLabel={deltaLabel}
                frustrationSeries={agents.data?.charts.frustrationTrend}
                getTileAvailability={getTileAvailability}
                githubConnect={source.githubConnect}
                heatmap={utilization.data?.charts.activityHeatmap}
                modelSeries={agents.data?.charts.modelUsageOverTime}
                modelTokenSeries={agents.data?.charts.modelTokensOverTime}
                periodLabel={periodLabel}
                row={row}
                sections={sections}
                stale={isRowStale(row, sectionStale)}
              />
            )}
          </div>
          {row.tour === DashboardRowTour.Stats ? (
            <>
              <div className="mt-5" data-tour={DashboardTourAnchor.Impact}>
                <AiImpactSlot
                  getTileAvailability={getTileAvailability}
                  githubConnect={source.githubConnect}
                  sectionFailed={sectionFailed}
                  sectionLoading={sectionLoading}
                  sectionStale={sectionStale}
                  sections={sections}
                />
              </div>
              <SessionMeshImpactRow period={period} scope={scope} />
            </>
          ) : null}
          {row.tour === recentSessionsAnchor &&
          isShown(DashboardTourAnchor.Sessions) ? (
            <div className="mt-5">
              <RecentSessions
                isError={sessionsFailed}
                isLoading={sessionsLoading}
                items={recentItems}
                parsing={analyzing}
                readsCloud={readsCloud}
              />
            </div>
          ) : null}
        </Reveal>
      ))}
    </div>
  );
}

const FIRST_REVEALED_ROW = "stats" as const;

function Reveal({
  show,
  motion,
  delay,
  children,
}: {
  show: boolean;
  motion: boolean;
  delay: number;
  children: ReactNode;
}) {
  if (!show) {
    return null;
  }
  return (
    <div
      data-ob-motion={motion ? "" : undefined}
      style={{
        animation: motion
          ? `ob-rise .5s cubic-bezier(.2,.7,.3,1) ${delay}ms both`
          : "none",
      }}
    >
      {children}
    </div>
  );
}

function RecentSessions({
  items,
  isLoading,
  isError,
  parsing,
  readsCloud,
}: {
  items: Parameters<typeof SyncedSessionsTable>[0]["items"];
  isLoading: boolean;
  isError: boolean;
  parsing: boolean;
  readsCloud: boolean;
}) {
  const localDescription = parsing
    ? DESKTOP_PARSING_SESSIONS_DESCRIPTION
    : DESKTOP_RECENT_SESSIONS_DESCRIPTION;
  return (
    <div data-tour={DashboardTourAnchor.Sessions}>
      <DashboardCard
        description={
          readsCloud ? DESKTOP_SYNCED_SESSIONS_DESCRIPTION : localDescription
        }
        title={
          readsCloud
            ? DESKTOP_SYNCED_SESSIONS_TITLE
            : DESKTOP_RECENT_SESSIONS_TITLE
        }
      >
        {renderSessions(items, isLoading, isError)}
      </DashboardCard>
    </div>
  );
}

function renderSessions(
  items: Parameters<typeof SyncedSessionsTable>[0]["items"],
  isLoading: boolean,
  isError: boolean
): ReactNode {
  if (isLoading) {
    return (
      <div className="py-8 text-center text-[var(--muted-foreground)] text-sm">
        Reading session logs…
      </div>
    );
  }
  if (isError) {
    return (
      <div className="py-8 text-center text-[var(--destructive)] text-sm">
        Recent sessions are temporarily unavailable.
      </div>
    );
  }
  return (
    <SyncedSessionsTable
      emptyState={
        <div className="py-8 text-center text-[var(--muted-foreground)] text-sm">
          No synced sessions found yet.
        </div>
      }
      getSessionHref={desktopSessionDetailHref}
      items={items}
    />
  );
}

type InsightsQueryResult = { isError: boolean; isFetching: boolean };

type SettleableQuery = {
  isSuccess: boolean;
  isError: boolean;
  isFetching: boolean;
};

function useInsightsErrorRecovery(
  delivery: InsightsQueryResult,
  utilization: InsightsQueryResult,
  agents: InsightsQueryResult
) {
  const queryClient = useQueryClient();
  const analyticsError =
    delivery.isError || utilization.isError || agents.isError;
  const [retrying, setRetrying] = useState(false);
  const sawFetchingRef = useRef(false);

  const handleRetry = useCallback(() => {
    sawFetchingRef.current = false;
    setRetrying(true);

    queryClient
      .invalidateQueries({ queryKey: insightsKeys.all })
      .catch(() => undefined);
  }, [queryClient]);

  useEffect(() => {
    if (!retrying) {
      return;
    }
    const anyFetching =
      delivery.isFetching || utilization.isFetching || agents.isFetching;
    if (anyFetching) {
      sawFetchingRef.current = true;
    }
    if (sawFetchingRef.current && !anyFetching) {
      setRetrying(false);
    }
  }, [
    retrying,
    delivery.isFetching,
    utilization.isFetching,
    agents.isFetching,
  ]);

  return { analyticsError, retrying, handleRetry };
}

function useSectionRefreshing(
  requestKey: string,
  delivery: SettleableQuery,
  utilization: SettleableQuery,
  agents: SettleableQuery
): boolean {
  const settled =
    (delivery.isSuccess || delivery.isError) &&
    (utilization.isSuccess || utilization.isError) &&
    (agents.isSuccess || agents.isError);
  return useDashboardRefreshing({
    requestKey,
    anyFetching:
      delivery.isFetching || utilization.isFetching || agents.isFetching,
    settled,
  });
}

const DASHBOARD_TOUR_LAYER_Z = 40;
