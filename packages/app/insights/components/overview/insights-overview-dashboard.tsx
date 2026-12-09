"use client";

import type { AgentSessionListItem } from "@repo/api/src/types/agent-session";
import { AgentSessionViewerScope } from "@repo/api/src/types/agent-session";
import type {
  InsightsScope,
  UtilizationInsightsResponse,
} from "@repo/api/src/types/insights";
import {
  InsightsScope as InsightsScopeValues,
  InsightsSection,
} from "@repo/api/src/types/insights";
import { SyncedSessionsTable } from "@repo/app/agents/components/sessions/synced-sessions-table";
import { DegradedState } from "@repo/app/agents/components/shared/degraded-state";
import { useAgentSessions } from "@repo/app/agents/hooks/use-agent-sessions";
import { SESSIONS_GLANCEABLE_COLUMNS } from "@repo/app/agents/hooks/use-sessions-view-state";
import { SessionSortKey } from "@repo/app/agents/lib/session-sort-group";
import { useInsightsDataSource } from "@repo/app/insights/data/insights-data-source";
import { useDashboardRange } from "@repo/app/insights/hooks/use-dashboard-range";
import {
  useAgentsInsights,
  useDeliveryInsights,
  useInsightsSectionRetry,
  useUtilizationInsights,
} from "@repo/app/insights/hooks/use-insights";
import {
  DASHBOARD_DATE_RANGES,
  type DashboardDateRange,
  WEB_DASHBOARD_RANGE_SURFACE,
} from "@repo/app/insights/lib/dashboard-range";
import {
  dashboardRangeHidesSessions,
  utilizationWindowSessionCount,
} from "@repo/app/insights/lib/dashboard-range-hides-sessions";
import {
  type DashboardSessionVolumeReport,
  deriveDashboardSessionVolumeReport,
} from "@repo/app/insights/lib/dashboard-session-volumes";
import { getSectionGitHubProvenance } from "@repo/app/insights/lib/github-provenance";
import { resolveMissingSourceTileAvailability } from "@repo/app/insights/lib/tile-availability";
import type { TileDescriptor } from "@repo/app/insights/lib/tile-catalog";
import { DateRangeFilter } from "@repo/app/shared/components/date-range-filter";
import { useResolvedOrDeadline } from "@repo/app/shared/hooks/use-resolved-or-deadline";
import {
  DATE_RANGE_LABELS,
  DateRange,
  getStartDateForRange,
} from "@repo/app/shared/lib/format-utils";
import { EmptyState } from "@repo/design-system/components/ui/empty-state";
import { Skeleton } from "@repo/design-system/components/ui/skeleton";
import { cn } from "@repo/design-system/lib/utils";
import { Clock3Icon, LayersIcon } from "lucide-react";
import {
  type ReactNode,
  useEffect,
  useEffectEvent,
  useMemo,
  useState,
} from "react";
import "../../../shared/components/paged-list-loading.css";
import { AiImpactSlot, resolveAiImpactState } from "./ai-impact-slot";
import { DashboardCard } from "./dashboard-card";
import {
  type DashboardContentState,
  resolveDashboardContentState,
} from "./dashboard-content-state";
import { DashboardRangeEmptyBody } from "./dashboard-range-empty-body";
import {
  DashboardRefreshingIndicator,
  useDashboardRefreshing,
} from "./dashboard-refreshing";
import {
  DashboardRowState,
  isRowRetrying,
  isRowStale,
  ROW_SECTIONS,
  recentSessionsAnchorRow,
  resolveDashboardRowState,
  visibleDashboardRows,
} from "./dashboard-row-sections";
import { DashboardRowSlot } from "./dashboard-row-slot";
import { DashboardRowContent } from "./dashboard-rows";
import { DashboardScopeControl } from "./dashboard-scope-control";
import {
  DASHBOARD_LOADING_LABEL,
  DashboardLoadingStatus,
  RECENT_SESSIONS_LOADING_LABEL,
} from "./dashboard-skeletons";
import { type DashboardRow, DashboardRowTour } from "./dashboard-tiles";
import {
  DashboardTourAnchor,
  ROW_TOUR_ANCHORS,
} from "./dashboard-tour-anchors";
import { WEB_RECENT_SESSIONS_TITLE } from "./recent-sessions-copy";
import { SessionMeshImpactRow } from "./session-mesh-impact-row";
import { useDashboardScope } from "./use-dashboard-scope";

const RECENT_SESSIONS_LIMIT = 8;
const RECENT_SESSIONS_SKELETON_HEIGHT = 320;
const RECENT_SESSIONS_PLACEHOLDER_ROWS = Array.from(
  { length: RECENT_SESSIONS_LIMIT },
  (_, index) => `recent-session-${index}`
);
export const DEFERRED_SESSIONS_RELEASE_DEADLINE_MS = 8000;
const RECENT_SESSIONS_RANGE: DateRange = "7d";
export const RECENT_SESSIONS_DESCRIPTION = `Always ${DATE_RANGE_LABELS[
  RECENT_SESSIONS_RANGE
].toLowerCase()} · latest synced agent runs`;
const ORG_SESSION_HISTORY_LIMIT = 1;

export type InsightsOverviewDashboardProps = {
  emptyStateAction?: ReactNode;
  emptyStateDescription: string;
  getSessionHref: (item: AgentSessionListItem) => string;
  onContentStateChange?: (state: DashboardContentState) => void;
  onSessionVolumeReport?: (report: DashboardSessionVolumeReport) => void;
  scope?: InsightsScope;
};

export function InsightsOverviewDashboard({
  emptyStateAction,
  emptyStateDescription,
  getSessionHref,
  onContentStateChange,
  onSessionVolumeReport,
  scope: initialScope = InsightsScopeValues.Me,
}: Readonly<InsightsOverviewDashboardProps>) {
  const source = useInsightsDataSource();
  const { scope, orgScopeAvailable, setScope } = useDashboardScope(
    source.availableScopes,
    initialScope
  );
  const { dateRange, setDateRange, period, periodLabel, deltaLabel } =
    useDashboardRange(WEB_DASHBOARD_RANGE_SURFACE);
  const delivery = useDeliveryInsights(period, scope, undefined);
  const utilization = useUtilizationInsights(period, scope, undefined);
  const agents = useAgentsInsights(period, scope, undefined);
  const startDate = useMemo(
    () => getStartDateForRange(RECENT_SESSIONS_RANGE),
    []
  );
  const viewerScope =
    scope === InsightsScopeValues.Me
      ? AgentSessionViewerScope.Self
      : AgentSessionViewerScope.Organization;

  const analyticsAllSucceeded =
    delivery.isSuccess && utilization.isSuccess && agents.isSuccess;
  const analyticsAllFailed =
    delivery.isError && utilization.isError && agents.isError;

  const anySectionSettled =
    delivery.isSuccess ||
    delivery.isError ||
    utilization.isSuccess ||
    utilization.isError ||
    agents.isSuccess ||
    agents.isError;
  const sectionsLoadedOrDeadline = useResolvedOrDeadline(
    anySectionSettled,
    DEFERRED_SESSIONS_RELEASE_DEADLINE_MS
  );
  const sessionsQuery = useAgentSessions(
    {
      limit: RECENT_SESSIONS_LIMIT,
      startDate,
      sortBy: SessionSortKey.LastActivity,
      sortDir: "desc",
      viewerScope,
    },
    {
      enabled: sectionsLoadedOrDeadline,
    }
  );
  const recentSessionsPending = !(
    sessionsQuery.isSuccess || sessionsQuery.isError
  );
  const empty =
    analyticsAllSucceeded &&
    sessionsQuery.isSuccess &&
    (sessionsQuery.data?.total ?? 0) === 0;
  const { emptyBody, orgHasNeverSynced, orgSessionHistoryPending } =
    useDashboardEmptyVerdict({
      dateRange,
      empty,
      utilization,
      viewerScope,
    });

  const sectionLoading = {
    [InsightsSection.Delivery]: !delivery.isSuccess,
    [InsightsSection.Utilization]: !utilization.isSuccess,
    [InsightsSection.Agents]: !agents.isSuccess,
  } as const;
  const sectionFailed = {
    [InsightsSection.Delivery]: delivery.isError,
    [InsightsSection.Utilization]: utilization.isError,
    [InsightsSection.Agents]: agents.isError,
  } as const;

  const retrySections = useInsightsSectionRetry(period, scope);
  const sectionFetching = {
    [InsightsSection.Delivery]: delivery.isFetching,
    [InsightsSection.Utilization]: utilization.isFetching,
    [InsightsSection.Agents]: agents.isFetching,
  } as const;
  const sectionStale = {
    [InsightsSection.Delivery]: delivery.isPlaceholderData,
    [InsightsSection.Utilization]: utilization.isPlaceholderData,
    [InsightsSection.Agents]: agents.isPlaceholderData,
  } as const;

  const analyticsAllSettled =
    (delivery.isSuccess || delivery.isError) &&
    (utilization.isSuccess || utilization.isError) &&
    (agents.isSuccess || agents.isError);
  const refreshing = useDashboardRefreshing({
    requestKey: `${period}:${scope}`,
    anyFetching:
      delivery.isFetching || utilization.isFetching || agents.isFetching,
    settled: analyticsAllSettled,
  });

  const sections = useMemo(
    () => ({
      [InsightsSection.Delivery]: delivery.data,
      [InsightsSection.Utilization]: utilization.data,
      [InsightsSection.Agents]: agents.data,
    }),
    [agents.data, delivery.data, utilization.data]
  );
  const sourceGetTileAvailability = source.getTileAvailability;
  const getTileAvailability = useMemo(
    () => (tile: TileDescriptor) => {
      const payloadAvailability = sections[tile.section]?.tileAvailability;
      const payloadGitHubProvenance = getSectionGitHubProvenance(
        sections[tile.section]
      );
      if (!sourceGetTileAvailability) {
        return resolveMissingSourceTileAvailability({
          tileId: tile.id,
          section: tile.section,
        });
      }
      return sourceGetTileAvailability({
        tileId: tile.id,
        section: tile.section,
        scope,
        payloadAvailability,
        payloadGitHubProvenance,
      });
    },
    [scope, sections, sourceGetTileAvailability]
  );

  const recentItems = sessionsQuery.data?.items ?? [];

  const visibleRows = visibleDashboardRows({
    sections,
    sectionFailed,
    sectionLoading,
  });
  const aiImpactState = resolveAiImpactState(sectionLoading, sectionFailed);
  const recentSessionsAnchor = recentSessionsAnchorRow(visibleRows);
  const loadingStatusLabel = dashboardLoadingStatusLabel({
    aiImpactState,
    populated: !analyticsAllFailed && emptyBody === null,
    recentSessionsAnchor,
    recentSessionsPending,
    sectionFailed,
    sectionLoading,
    visibleRows,
  });

  const contentState = resolveDashboardContentState({
    analyticsAllFailed,
    analyticsAllSettled,
    empty,
    emptyBodyShown: emptyBody !== null,
    orgHasNeverSynced,
    orgSessionHistoryPending,
    recentSessionsPending,
  });
  const publishContentState = useEffectEvent((state: DashboardContentState) => {
    onContentStateChange?.(state);
  });
  useEffect(() => {
    publishContentState(contentState);
  }, [contentState]);

  const utilizationSettled = utilization.isSuccess || utilization.isError;
  const utilizationData = utilization.data;
  const publishSessionVolumeReport = useEffectEvent(
    (report: DashboardSessionVolumeReport) => {
      onSessionVolumeReport?.(report);
    }
  );
  useEffect(() => {
    if (utilizationSettled) {
      publishSessionVolumeReport(
        deriveDashboardSessionVolumeReport(utilizationData, scope)
      );
    }
  }, [utilizationSettled, utilizationData, scope]);

  let body: ReactNode;
  let bodyFillsPage = false;
  if (analyticsAllFailed) {
    body = (
      <DegradedState message="Dashboard metrics are temporarily unavailable. Refresh to try again." />
    );
  } else if (emptyBody === null) {
    body = visibleRows.map((row) => {
      const rowState = resolveDashboardRowState(
        row,
        sectionLoading,
        sectionFailed
      );
      return (
        <div className="min-w-0" key={row.tour}>
          <div
            data-tour={
              rowState === DashboardRowState.Failed
                ? undefined
                : ROW_TOUR_ANCHORS[row.tour]
            }
          >
            <DashboardRowSlot
              onRetry={() => retrySections(ROW_SECTIONS[row.tour])}
              retrying={isRowRetrying(row, sectionFetching)}
              row={row}
              state={rowState}
            >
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
            </DashboardRowSlot>
          </div>
          {row.tour === DashboardRowTour.Stats ? (
            <>
              <div
                className="mt-5"
                data-tour={
                  aiImpactState === DashboardRowState.Ready
                    ? DashboardTourAnchor.Impact
                    : undefined
                }
              >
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
          {row.tour === recentSessionsAnchor ? (
            <div
              className="mt-5"
              data-tour={
                sessionsQuery.isError ? undefined : DashboardTourAnchor.Sessions
              }
            >
              <RecentSessions
                getSessionHref={getSessionHref}
                isError={sessionsQuery.isError}
                isLoading={recentSessionsPending}
                items={recentItems}
              />
            </div>
          ) : null}
        </div>
      );
    });
  } else {
    bodyFillsPage = true;
    body = (
      <DashboardReplacedBody
        action={emptyStateAction}
        description={emptyStateDescription}
        kind={emptyBody}
        onShowAllTime={() => setDateRange(DateRange.AllTime)}
      />
    );
  }

  return (
    <div
      className={cn(
        "flex min-w-0 flex-col gap-5",
        bodyFillsPage && "min-h-0 flex-1"
      )}
    >
      <div className="flex min-w-0 items-center justify-start gap-3 overflow-x-auto sm:justify-end">
        <DashboardRefreshingIndicator refreshing={refreshing} />
        <DashboardLoadingStatus label={loadingStatusLabel} />
        <DateRangeFilter
          onChange={setDateRange}
          ranges={DASHBOARD_DATE_RANGES}
          value={dateRange}
        />
        <DashboardScopeControl
          available={orgScopeAvailable}
          onValueChange={setScope}
          scope={scope}
        />
      </div>
      {body}
      {needsStandaloneMeshRow(analyticsAllFailed, emptyBody) ? (
        <SessionMeshImpactRow period={period} scope={scope} />
      ) : null}
    </div>
  );
}

function dashboardLoadingStatusLabel({
  aiImpactState,
  populated,
  recentSessionsAnchor,
  recentSessionsPending,
  sectionFailed,
  sectionLoading,
  visibleRows,
}: {
  aiImpactState: DashboardRowState;
  populated: boolean;
  recentSessionsAnchor: DashboardRow["tour"];
  recentSessionsPending: boolean;
  sectionFailed: Parameters<typeof resolveDashboardRowState>[2];
  sectionLoading: Parameters<typeof resolveDashboardRowState>[1];
  visibleRows: readonly DashboardRow[];
}): string {
  if (!populated) {
    return "";
  }
  const rowsLoading =
    aiImpactState === DashboardRowState.Loading ||
    visibleRows.some(
      (row) =>
        resolveDashboardRowState(row, sectionLoading, sectionFailed) ===
        DashboardRowState.Loading
    );
  if (rowsLoading) {
    return DASHBOARD_LOADING_LABEL;
  }
  const recentSessionsShown = visibleRows.some(
    (row) => row.tour === recentSessionsAnchor
  );
  return recentSessionsShown && recentSessionsPending
    ? RECENT_SESSIONS_LOADING_LABEL
    : "";
}

function DashboardEmptyBody({
  action,
  description,
}: Readonly<{ action?: ReactNode; description: string }>) {
  return (
    <div
      className="flex min-h-0 flex-1 flex-col"
      data-tour={DashboardTourAnchor.GettingStarted}
    >
      <EmptyState
        action={action}
        className="min-h-[360px] rounded-xl border border-border/70 bg-card"
        description={description}
        icon={LayersIcon}
        title="No agent sessions yet"
      />
    </div>
  );
}

function RecentSessions({
  items,
  isLoading,
  isError,
  getSessionHref,
}: {
  items: AgentSessionListItem[];
  isLoading: boolean;
  isError: boolean;
  getSessionHref: (item: AgentSessionListItem) => string;
}) {
  return (
    <DashboardCard
      description={RECENT_SESSIONS_DESCRIPTION}
      title={WEB_RECENT_SESSIONS_TITLE}
    >
      {isLoading ? (
        <div
          aria-hidden="true"
          className="flex w-full list-loading-shimmer flex-col overflow-hidden rounded-lg"
          data-recent-sessions-loading=""
          inert
          style={{ height: `${RECENT_SESSIONS_SKELETON_HEIGHT}px` }}
        >
          <div className="flex h-10 shrink-0 items-center gap-6 border-b px-4">
            <Skeleton className="h-3 w-24" />
            <Skeleton className="h-3 w-16" />
            <Skeleton className="ml-auto h-3 w-12" />
          </div>
          {RECENT_SESSIONS_PLACEHOLDER_ROWS.map((rowId) => (
            <div
              className="flex flex-1 items-center gap-6 border-b px-4 last:border-b-0"
              key={rowId}
            >
              <Skeleton className="h-3 w-2/5" />
              <Skeleton className="h-3 w-1/6" />
              <Skeleton className="ml-auto h-3 w-12" />
            </div>
          ))}
        </div>
      ) : null}
      {isError ? (
        <div className="py-8 text-center text-destructive text-sm">
          Recent sessions are temporarily unavailable.
        </div>
      ) : null}
      {isLoading || isError ? null : (
        <SyncedSessionsTable
          emptyState={
            <EmptyState
              className="py-12"
              description="No synced sessions have arrived yet."
              icon={Clock3Icon}
              title="No recent sessions"
            />
          }
          getSessionHref={getSessionHref}
          items={items}
          visibleColumns={SESSIONS_GLANCEABLE_COLUMNS}
        />
      )}
    </DashboardCard>
  );
}

const DashboardEmptyBodyKind = {
  NoSessions: "no-sessions",
  RangeHidesSessions: "range-hides-sessions",
} as const;
type DashboardEmptyBodyKind =
  (typeof DashboardEmptyBodyKind)[keyof typeof DashboardEmptyBodyKind];

function DashboardReplacedBody({
  action,
  description,
  kind,
  onShowAllTime,
}: Readonly<{
  action?: ReactNode;
  description: string;
  kind: DashboardEmptyBodyKind;
  onShowAllTime: () => void;
}>) {
  if (kind === DashboardEmptyBodyKind.RangeHidesSessions) {
    return <DashboardRangeEmptyBody onShowAllTime={onShowAllTime} />;
  }
  return <DashboardEmptyBody action={action} description={description} />;
}

function useDashboardEmptyVerdict({
  dateRange,
  empty,
  utilization,
  viewerScope,
}: {
  dateRange: DashboardDateRange;
  empty: boolean;
  utilization: {
    data?: UtilizationInsightsResponse;
    isPlaceholderData: boolean;
  };
  viewerScope: AgentSessionViewerScope;
}): {
  emptyBody: DashboardEmptyBodyKind | null;
  orgHasNeverSynced: boolean;
  orgSessionHistoryPending: boolean;
} {
  const {
    hasSessions: orgHistoryHasSessions,
    neverSynced: orgHasNeverSynced,
    pending: orgSessionHistoryPending,
  } = useOrgSessionHistory(viewerScope, empty);
  const windowSessionCount = utilizationWindowSessionCount(
    utilization.data,
    utilization.isPlaceholderData
  );
  let decided: DashboardEmptyBodyKind | null | undefined = null;
  if (!empty) {
    decided = null;
  } else if (
    dashboardRangeHidesSessions({
      dateRange,
      windowSessionCount,
      hasSessionsOutsideWindow: orgHistoryHasSessions,
    })
  ) {
    decided = DashboardEmptyBodyKind.RangeHidesSessions;
  } else if (!orgHistoryHasSessions) {
    decided = DashboardEmptyBodyKind.NoSessions;
  } else if (utilization.isPlaceholderData) {
    decided = undefined;
  } else if (!((windowSessionCount ?? 0) > 0)) {
    decided = DashboardEmptyBodyKind.NoSessions;
  }
  const [held, setHeld] = useState<DashboardEmptyBodyKind | null>(null);
  if (decided !== undefined && decided !== held) {
    setHeld(decided);
  }
  const emptyBody = decided === undefined ? held : decided;
  return { emptyBody, orgHasNeverSynced, orgSessionHistoryPending };
}

function useOrgSessionHistory(
  viewerScope: AgentSessionViewerScope,
  enabled: boolean
): { hasSessions: boolean; neverSynced: boolean; pending: boolean } {
  const query = useAgentSessions(
    { countOnly: true, limit: ORG_SESSION_HISTORY_LIMIT, viewerScope },
    { enabled }
  );
  return {
    hasSessions: query.isSuccess && (query.data?.total ?? 0) > 0,
    neverSynced: query.isSuccess && (query.data?.total ?? 0) === 0,
    pending: !(query.isSuccess || query.isError),
  };
}

function needsStandaloneMeshRow(
  allFailed: boolean,
  emptyBody: ReactNode | null
) {
  return allFailed || emptyBody !== null;
}
