import { renderSessionPriorityCell } from "@repo/app/agents/components/sessions/session-priority-cell";
import { SessionsListSurfaceV2 } from "@repo/app/agents/components/sessions/sessions-list-surface-v2";
import { useSessionLinkedEntitySeams } from "@repo/app/agents/components/sessions/use-session-linked-entity-seams";
import { useSessionsBulkTagActions } from "@repo/app/agents/components/sessions/use-sessions-bulk-tag-actions";
import { useSessionsRegisteredBulkActions } from "@repo/app/agents/components/sessions/use-sessions-registered-bulk-actions";
import { useSessionsHostControlledView } from "@repo/app/agents/hooks/use-sessions-host-controlled-view";
import { hideSessionGroupedColumn } from "@repo/app/agents/lib/session-grouping";
import {
  isSyncStateFoldActive,
  toSessionTableRowWithSyncFold,
} from "@repo/app/agents/lib/session-status-fold";
import { applySessionsHostViewChange } from "@repo/app/agents/lib/sessions-host-view-change";
import {
  SESSIONS_HOST_GROUP_OPTIONS,
  SESSIONS_HOST_GROUP_OPTIONS_WITHOUT_PRIORITY,
  type SessionsHostViewState,
} from "@repo/app/agents/lib/sessions-list-view-adapter";
import { SESSION_COUNT_SITE } from "@repo/app/shared/counts/session-count-population-reconciliation";
import { useFeatureFlagEnabled } from "@repo/app/shared/feature-flags/use-feature-flag-enabled";
import { useCoarseNow } from "@repo/app/shared/hooks/use-coarse-now";
import { SESSION_DURATION_TICK_MS } from "@repo/app/shared/lib/session-trace/timeline-duration";
import { Profiler, useCallback, useMemo } from "react";
import { DESKTOP_AGENT_COACHING_TIPS_FEATURE_FLAG_KEY } from "../../../shared/feature-flags";
import { useRouteScrollerRegistration } from "../../navigation/route-scroller-context";
import { desktopSessionDetailHref } from "../../shared-agent-sessions/session-hrefs";
import { useOnlineStatus } from "../../shared-agent-sessions/use-online-status";
import { AgentCoachingTips } from "./agent-coaching-tips";
import { SessionsFileAccessBanner } from "./sessions-file-access-banner";
import {
  DesktopSessionsConnectOutcome,
  useDesktopSessionsGitHubConnectGate,
} from "./sessions-summary-cards-with-github-connect";
import type { DesktopSessionsSurfaceInput } from "./sessions-surface-input";

export const SESSIONS_LIST_FOOTER_COUNT_SITE =
  SESSION_COUNT_SITE.SessionsListFooterThisDevice;

export function SessionsV2View({
  input,
}: {
  input: DesktopSessionsSurfaceInput;
}) {
  const {
    coachingLookbackDays,
    columnOrder,
    columnWidths,
    customFields,
    dateRange,
    handleTimezoneModeChange,
    timezoneMode,
    errorRecoveryAction,
    facetFilters,
    favorites,
    getIssueHref,
    groupBy,
    handleRetry,
    handleScopeChange,
    hasConnectedAgent,
    hasSessionsOutsideWindow,
    hiddenSummaryCardIds,
    isAuthenticated,
    isDateRangeSettled,
    isListPlaceholderPage,
    listReadState,
    isSessionsSyncing,
    isSessionsTableLoading,
    stallPhase,
    tableLoadingLabel,
    isSummaryLoading,
    items,
    maxSortRules,
    onColumnOrderChange,
    onColumnWidthChange,
    onGroupedViewChange,
    onRenderCommit,
    page,
    pagedSource,
    renderTags,
    resetView,
    search,
    secondarySorts,
    sessionsExportItem,
    setGroupBy,
    setPage,
    setSecondarySorts,
    setSort,
    showLinkedEntityColumns,
    showPriorityColumn,
    sortDir,
    sortKey,
    summaryCards,
    summaryUsage,
    toggleColumn,
    toggleSummaryCard,
    total,
    viewMemory,
    visibleColumns,
  } = input;

  const now = useCoarseNow(SESSION_DURATION_TICK_MS);
  const registerRouteScroller = useRouteScrollerRegistration();
  const foldActive = isSyncStateFoldActive(
    hideSessionGroupedColumn(visibleColumns, groupBy)
  );
  const rows = useMemo(
    () =>
      items.map((item) =>
        toSessionTableRowWithSyncFold(item, foldActive, { now })
      ),
    [items, foldActive, now]
  );

  const itemById = useMemo(
    () => new Map(items.map((item) => [item.id, item])),
    [items]
  );
  const isOnline = useOnlineStatus();
  const tagActions = useSessionsBulkTagActions(rows, !isOnline);
  const bulkActions = useSessionsRegisteredBulkActions({
    favorites,
    items,
    readOnly: !(isOnline && showLinkedEntityColumns),
    tagActions,
  });
  const { renderIssues, renderProjects } = useSessionLinkedEntitySeams({
    getIssueHref,
    itemById,
    rows,
    showLinkedEntityColumns,
  });

  const { connectState, githubConnect, githubConnected } =
    useDesktopSessionsGitHubConnectGate(isAuthenticated);
  const coachingTipsEnabled = useFeatureFlagEnabled(
    DESKTOP_AGENT_COACHING_TIPS_FEATURE_FLAG_KEY
  );

  const searchTerm = search ?? "";
  const hostView: SessionsHostViewState = useMemo(
    () => ({
      dateRange,
      facets: facetFilters,
      groupBy,
      page,
      scopeUserId: null,
      search: searchTerm,
      secondarySorts,
      sortDir,
      sortKey,
      visibleColumns,
    }),
    [
      dateRange,
      facetFilters,
      groupBy,
      page,
      searchTerm,
      secondarySorts,
      sortDir,
      sortKey,
      visibleColumns,
    ]
  );

  const handleHostViewChange = useCallback(
    (next: SessionsHostViewState) => {
      applySessionsHostViewChange(
        next,
        {
          dateRange,
          facets: facetFilters,
          groupBy,
          pageIndex: page,
          scopeUserId: null,
          search: searchTerm,
          secondarySorts,
          sortDir,
          sortKey,
          visibleColumns,
        },
        {
          onScopeChange: handleScopeChange,
          replacePage: setPage,
          setGroupBy,
          setSecondarySorts,
          setSort,
          toggleColumn,
        }
      );
    },
    [
      dateRange,
      facetFilters,
      groupBy,
      handleScopeChange,
      page,
      searchTerm,
      secondarySorts,
      setGroupBy,
      setPage,
      setSecondarySorts,
      setSort,
      sortDir,
      sortKey,
      toggleColumn,
      visibleColumns,
    ]
  );

  const { controlledView, resetLocalView } = useSessionsHostControlledView({
    customFields,
    hostView,
    listReadState,
    memory: viewMemory,
    onHostViewChange: handleHostViewChange,
    total,
  });

  const handleResetView = useCallback(() => {
    resetLocalView();
    resetView();
  }, [resetLocalView, resetView]);

  const resolveSessionHref = useCallback(
    (row: { id: string }) => {
      const item = itemById.get(row.id);
      return item ? desktopSessionDetailHref(item) : null;
    },
    [itemById]
  );

  return (
    <>
      <SessionsFileAccessBanner />
      <DesktopSessionsConnectOutcome state={connectState} />
      {coachingTipsEnabled ? (
        <div className="px-4 pt-4 pb-3">
          <AgentCoachingTips
            isLookbackSettled={isDateRangeSettled}
            lookbackDays={coachingLookbackDays}
          />
        </div>
      ) : null}

      <div
        aria-busy={
          isSessionsTableLoading && stallPhase !== "hard" ? "true" : undefined
        }
        className="flex min-h-0 flex-1 flex-col"
      >
        <Profiler id="sessions_list" onRender={onRenderCommit}>
          <SessionsListSurfaceV2
            bulkActions={bulkActions.actions}
            className="min-h-0 flex-1"
            columnOrder={columnOrder}
            columnWidths={columnWidths}
            controlledView={controlledView}
            customFields={customFields}
            errorRecoveryAction={errorRecoveryAction}
            exportItem={sessionsExportItem}
            favorites={favorites}
            getSessionHref={resolveSessionHref}
            groupLinkMemory={viewMemory}
            groupOptions={
              showPriorityColumn
                ? SESSIONS_HOST_GROUP_OPTIONS
                : SESSIONS_HOST_GROUP_OPTIONS_WITHOUT_PRIORITY
            }
            hasConnectedAgent={hasConnectedAgent}
            hasSessionsOutsideWindow={hasSessionsOutsideWindow}
            hiddenSummaryCards={hiddenSummaryCardIds}
            isLoading={isSummaryLoading}
            isPending={isSessionsTableLoading}
            isPlaceholderPage={isListPlaceholderPage}
            isSyncing={isSessionsSyncing}
            loadingLabel={tableLoadingLabel}
            maxSortRules={maxSortRules}
            onColumnOrderChange={onColumnOrderChange}
            onColumnWidthChange={onColumnWidthChange}
            onGroupedViewChange={onGroupedViewChange}
            onResetView={handleResetView}
            onRetry={handleRetry}
            onTimezoneModeChange={handleTimezoneModeChange}
            onToggleSummaryCard={toggleSummaryCard}
            pagedSource={pagedSource}
            renderIssues={renderIssues}
            renderPriority={
              showPriorityColumn ? renderSessionPriorityCell : undefined
            }
            renderProjects={renderProjects}
            renderTags={renderTags}
            rows={rows}
            stallPhase={stallPhase}
            summaryCards={{
              ...summaryCards,
              authenticated: isAuthenticated,
              githubConnect,
              githubConnected,
            }}
            tableScrollRef={registerRouteScroller}
            timezoneMode={timezoneMode}
            usage={summaryUsage}
          />
        </Profiler>
      </div>
      {bulkActions.confirmationDialog}
    </>
  );
}
