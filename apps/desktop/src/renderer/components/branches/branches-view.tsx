import type { SortDirection } from "@closedloop-ai/design-system/components/ui/sortable-column-header";
import { branchListCohortKey } from "@repo/api/src/types/branch-list-cohort";
import { BranchesListSurfaceV2 } from "@repo/app/branches/components/branches-list-surface-v2";
import type { BranchesStallCta } from "@repo/app/branches/components/branches-stall-cta";
import type { BranchesToolbarProps } from "@repo/app/branches/components/branches-toolbar-model";
import { useBranchesRegisteredBulkActions } from "@repo/app/branches/components/use-branches-registered-bulk-actions";
import type { BranchesDataSource } from "@repo/app/branches/data-source/branches-data-source";
import { useBranchesDataSource } from "@repo/app/branches/data-source/provider";
import {
  useBranchServedStatusOrderingReset,
  useUrlSyncedBranchServerState,
} from "@repo/app/branches/hooks/use-branch-filter-state";
import {
  useBranchSavedViews,
  useBranchSavedViewsStore,
} from "@repo/app/branches/hooks/use-branch-saved-views";
import { useBranchViewState } from "@repo/app/branches/hooks/use-branch-view-state";
import { useBranchesPageData } from "@repo/app/branches/hooks/use-branches";
import { useBranchesServerGroups } from "@repo/app/branches/hooks/use-branches-server-groups";
import { useBranchesTagUniverse } from "@repo/app/branches/hooks/use-branches-tag-universe";
import {
  resolveBranchCohortEvaluationNow,
  resolveBranchCohortNotice,
} from "@repo/app/branches/lib/branch-cohort-transparency";
import { branchFiltersAreActive } from "@repo/app/branches/lib/branch-list-state";
import {
  branchListHasCompletePopulation,
  isBranchPageDataPresentationPending,
  resolveBranchPageState,
  selectPresentedBranchPageData,
} from "@repo/app/branches/lib/branch-page-state";
import { adaptBranchRows } from "@repo/app/branches/lib/branch-row-adapter";
import type { BranchAppliedArrangement } from "@repo/app/branches/lib/branch-saved-views";
import { buildBranchServerPageFilters } from "@repo/app/branches/lib/branch-server-page-query";
import type {
  BranchSortDir,
  BranchSortKey,
} from "@repo/app/branches/lib/branch-sort-group";
import { resolveBranchesStallCtaSignals } from "@repo/app/branches/lib/branches-stall-cta";
import {
  resolveBranchesSummaryErrored,
  resolveBranchesSummaryPending,
} from "@repo/app/branches/lib/branches-summary-state";
import { useFeatureFlagGate } from "@repo/app/shared/feature-flags/use-feature-flag-enabled";
import { useSharedDateRange } from "@repo/app/shared/hooks/use-shared-date-range";
import { useSharedTimezoneMode } from "@repo/app/shared/hooks/use-shared-timezone-mode";
import { ARTIFACT_STATUS_ROOT_ORDER_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import {
  type DateRange,
  getStableDateWindowForRange,
} from "@repo/app/shared/lib/format-utils";
import { keepPreviousData } from "@tanstack/react-query";
import { Profiler, useCallback, useEffect, useMemo, useRef } from "react";
import { RendererRenderView } from "../../../shared/render-commit-event";
import { DesktopAppCoreMode } from "../../shared-agent-sessions/desktop-app-core-mode";
import { useDesktopAppCoreMode } from "../../shared-agent-sessions/desktop-app-core-provider";
import { useOnlineStatus } from "../../shared-agent-sessions/use-online-status";
import {
  desktopBranchDetailHref,
  desktopBranchSessionChipHref,
  desktopBranchSessionsHref,
} from "../../shared-branches/branch-hrefs";
import { DesktopBranchesSource } from "../../shared-branches/desktop-branches-source";
import { DesktopConnectStatus } from "../../shared-branches/desktop-connect-status";
import { DesktopGitHubConnectSurface } from "../../shared-branches/desktop-github-connect-copy";
import {
  resolveBranchesListCause,
  useRenderCommitInstrumentation,
} from "../sessions/use-render-commit-instrumentation";
import { BranchesStallAccountCta } from "./branches-stall-account-cta";
import { branchesSummaryConnectAsk } from "./branches-summary-connect-ask";
import { useBranchesListDeadEndTelemetry } from "./use-branches-dead-end-telemetry";
import { useBranchesListRecovery } from "./use-branches-list-recovery";
import { useDesktopBranchesCustomFieldsController } from "./use-desktop-branches-custom-fields-controller";
import { useDesktopGitHubConnect } from "./use-desktop-github-connect";

const DESKTOP_BRANCHES_SCROLL_CONTAINER_TEST_ID = "branches-scroll-container";
const DESKTOP_BRANCHES_HISTORY_LIST_TEST_ID = "branches-history-list";

export function BranchesView({
  dataSource,
  isActive = true,
}: {
  dataSource?: BranchesDataSource;
  isActive?: boolean;
} = {}) {
  return (
    <DesktopBranchesSource override={dataSource}>
      <BranchesViewContent isActive={isActive} />
    </DesktopBranchesSource>
  );
}

function BranchesViewContent({ isActive }: { isActive: boolean }) {
  const isOnline = useOnlineStatus();
  const {
    connectAction: githubConnectAction,
    connectState,
    connectTarget: githubConnect,
  } = useDesktopGitHubConnect("/branches");
  const {
    dateRange,
    setDateRange,
    isPending: isDateRangePending,
  } = useSharedDateRange("desktop");
  const { timezoneMode, setTimezoneMode, isTimezoneModeReady } =
    useSharedTimezoneMode("desktop");
  const {
    sortKey,
    sortDir,
    visibleColumns,
    hiddenColumns,
    columnOrder,
    setColumnOrder,
    columnWidths,
    setColumnWidth,
    pageSize: savedPageSize,
    setSort,
    toggleColumn,
    hiddenSummaryCards,
    toggleSummaryCard,
    isViewReady,
    remembered,
  } = useBranchViewState("desktop", true);
  const savedViewsStore = useBranchSavedViewsStore("desktop", true);
  const dataSource = useBranchesDataSource();
  const showPriorityColumn = dataSource.updatePriority !== undefined;
  const showTagsColumn = dataSource.supportsTags === true;
  const showProjectColumn = dataSource.supportsProject === true;
  const tagUniverse = useBranchesTagUniverse(remembered, showTagsColumn);
  const serverControls = useUrlSyncedBranchServerState(
    {
      isArrangementSettled: savedViewsStore.isArrangementSettled,
      remembered,
      universes: tagUniverse,
    },
    showTagsColumn
  );

  const statusOrderingGate = useFeatureFlagGate(
    ARTIFACT_STATUS_ROOT_ORDER_FEATURE_FLAG_KEY
  );
  const branchPageSize = serverControls.pageSize;
  const { startDate, endDate } = getStableDateWindowForRange(
    dateRange,
    timezoneMode
  );
  const pageDataFilters = useMemo(
    () =>
      buildBranchServerPageFilters({
        filters: serverControls.filters,
        page: serverControls.page,
        pageSize: branchPageSize,
        sortKey,
        sortDir,
        startDate,
        endDate,
      }),
    [
      endDate,
      branchPageSize,
      serverControls.filters,
      serverControls.page,
      sortKey,
      sortDir,
      startDate,
    ]
  );
  const {
    data: pageData,
    continuation,
    isPending,
    isError,
    error: listError,
    isPlaceholderData,
    refetch,
    analyticsPending,
    analyticsError,
    refetchAnalytics,
    servedStatusOrdering,
  } = useBranchesPageData(pageDataFilters, {
    enabled:
      serverControls.isReadReady &&
      isActive &&
      statusOrderingGate.isReady &&
      isTimezoneModeReady &&
      !isDateRangePending,
    placeholderData: keepPreviousData,
  });
  const presentedPageData = selectPresentedBranchPageData(pageData, {
    isPlaceholderData,
    isViewReady,
  });
  const pageDataPresentationPending = isBranchPageDataPresentationPending({
    isPending,
    isPlaceholderData,
    isError,
    isViewReady,
    pageData,
  });
  const data = presentedPageData?.list;
  const evaluationNow = useMemo(
    () =>
      resolveBranchCohortEvaluationNow(
        data?.lastActiveCohort?.evaluationNow,
        data?.pageInfo?.now
      ),
    [data]
  );
  const rows = useMemo(
    () =>
      adaptBranchRows(data?.items ?? [], {
        now: evaluationNow,
        preferCanonicalLastActive: true,
      }),
    [data, evaluationNow]
  );

  const getBranchHref = desktopBranchDetailHref;
  const getSessionsHref = desktopBranchSessionsHref;
  const getSessionHref = desktopBranchSessionChipHref;

  useBranchServedStatusOrderingReset(
    servedStatusOrdering,
    serverControls.setPage
  );

  const {
    filters,
    page,
    setPage,
    filteredRows,
    pagedRows,
    total,
    totalPages,
    pageSize: resolvedPageSize,
    handleFiltersChange,
    handleGroupingChange,
    handleCollapsedGroupsChange,
  } = resolveBranchPageState({
    server: serverControls,
    data,
    rows,
    pageSize: branchPageSize,
  });
  const hasCompletePopulation = branchListHasCompletePopulation(data);
  const { serverGroups, isPending: serverGroupsPending } =
    useBranchesServerGroups({
      collapsedGroups: serverControls.collapsedGroups,
      enabled:
        serverControls.isReadReady &&
        isActive &&
        statusOrderingGate.isReady &&
        isTimezoneModeReady &&
        !isDateRangePending &&
        !isError,
      filters: pageDataFilters,
      grouping: serverControls.grouping,
      useOffsetContinuation: continuation !== undefined,
    });
  const listRows = serverGroups?.rows ?? pagedRows;
  const bulkActions = useBranchesRegisteredBulkActions(listRows, !isOnline);
  const isCloudMode = useDesktopAppCoreMode() === DesktopAppCoreMode.Cloud;
  const customFields = useDesktopBranchesCustomFieldsController(
    isCloudMode,
    listRows
  );
  const handleSort = (column: string, direction: SortDirection) => {
    setSort(column as BranchSortKey, direction as BranchSortDir);
    serverControls.setPage(0);
  };
  const cohortNotice = useMemo(
    () =>
      resolveBranchCohortNotice({
        rows: filteredRows,
        total,
        hasData: presentedPageData !== undefined,
        hasFiniteWindow: startDate !== undefined,
        isPlaceholderData,
        placeholderFailed: isPlaceholderData && isError,
        completeCorpus: hasCompletePopulation,
        renderNow: evaluationNow,
        cohortKey: branchListCohortKey(pageDataFilters),
        producerCohort: data?.lastActiveCohort,
      }),
    [
      data,
      evaluationNow,
      filteredRows,
      hasCompletePopulation,
      isError,
      isPlaceholderData,
      pageDataFilters,
      presentedPageData,
      startDate,
      total,
    ]
  );

  const { applyArrangement } = serverControls;
  const applySavedArrangement = useCallback(
    (arrangement: BranchAppliedArrangement) => {
      applyArrangement(arrangement);
      setDateRange(arrangement.dateRange);
    },
    [applyArrangement, setDateRange]
  );
  useBranchSavedViews(
    savedViewsStore,
    {
      sortKey,
      sortDir,
      dateRange,
      hiddenColumns,
      columnOrder,
      columnWidths,
      pageSize: savedPageSize,
      filters,
      grouping: serverControls.grouping,
      collapsedGroups: serverControls.collapsedGroups,
    },
    {
      applyArrangement: applySavedArrangement,
      applyFilters: handleFiltersChange,
    }
  );

  const summaryAnalyticsErrored = resolveBranchesSummaryErrored({
    analyticsError,
    listError: false,
    pageDataAnalyticsError: presentedPageData?.analyticsError === true,
  });
  const summaryCardsErrored = resolveBranchesSummaryErrored({
    analyticsError,
    listError: isError,
    pageDataAnalyticsError: presentedPageData?.analyticsError === true,
  });
  const summaryAnalyticsPending = resolveBranchesSummaryPending({
    analyticsPending,
    listPending: pageDataPresentationPending,
    hasData: data !== undefined,
  });

  const dateRangeRef = useRef(dateRange);
  useEffect(() => {
    if (dateRangeRef.current !== dateRange) {
      dateRangeRef.current = dateRange;
      serverControls.setPage(0);
    }
  }, [dateRange, serverControls]);

  const handleDateRangeChange = (next: DateRange) => {
    setDateRange(next);
  };

  const handlePageSizeChange = (nextPageSize: number) => {
    serverControls.setPageSize(nextPageSize);
  };

  useEffect(() => {
    if (!data?.pageInfo || isPlaceholderData || data.total === 0) {
      return;
    }
    const repairedPage = data.pageInfo.offset / data.pageInfo.limit;
    if (repairedPage !== serverControls.page) {
      serverControls.setPage(repairedPage);
    }
  }, [data?.pageInfo, data?.total, isPlaceholderData, serverControls]);

  const hasActiveFilters = branchFiltersAreActive(filters);
  const { onRetry: handleListRetry } = useBranchesListDeadEndTelemetry({
    hasActiveFilters,
    hasWindow: startDate !== undefined,
    isActive,
    isError,
    isPending: pageDataPresentationPending,
    listError,
    onRetry: refetch,
    visibleRowCount: pagedRows.length,
  });
  const { handleRetry: handleListRetryWithStall, stallPhase } =
    useBranchesListRecovery({
      isBlockingLoad: pageDataPresentationPending,
      refetch: handleListRetry,
    });
  const stallCta: BranchesStallCta = {
    connectOutcome: (
      <DesktopConnectStatus
        state={connectState}
        variant={DesktopGitHubConnectSurface.StalledList}
      />
    ),
    createAccountAction: <BranchesStallAccountCta />,
    githubConnect,
    signals: resolveBranchesStallCtaSignals(githubConnectAction),
  };
  const toolbarProps: BranchesToolbarProps = {
    approved: true,
    dateRange,
    facets: data?.facets,
    filters,
    hiddenSummaryCards,
    now: evaluationNow,
    onDateRangeChange: handleDateRangeChange,
    onFiltersChange: handleFiltersChange,
    onResetView: serverControls.resetView,
    onTimezoneModeChange: setTimezoneMode,
    onToggleColumn: toggleColumn,
    onToggleSummaryCard: toggleSummaryCard,
    rows,
    timezoneMode,
    visibleColumns,
  };
  const summaryBandProps = {
    cohortNotice,
    onSummaryRetry: () => {
      refetchAnalytics().catch(() => undefined);
    },
    summaryAnalyticsErrored,
    summaryCards: presentedPageData?.analytics,
    summaryCardsErrored,
    summaryCardsPending: summaryAnalyticsPending,
    summaryCardsReloading: isPlaceholderData,
  };
  const onRenderCommit = useRenderCommitInstrumentation({
    causeInputs: null,
    itemCount: pagedRows.length,
    resolveCause: resolveBranchesListCause,
    view: RendererRenderView.BranchesList,
  });
  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col">
      <h1 className="sr-only">Branches</h1>
      <Profiler id="branches_list" onRender={onRenderCommit}>
        <BranchesListSurfaceV2
          allRows={filteredRows}
          bulkActions={bulkActions.actions}
          className="min-h-0 min-w-0 flex-1 overflow-hidden"
          collapsedGroups={serverControls.collapsedGroups}
          columnOrder={columnOrder}
          columnWidths={columnWidths}
          continuation={continuation}
          customFields={customFields}
          getBranchHref={getBranchHref}
          getSessionHref={getSessionHref}
          getSessionsHref={getSessionsHref}
          githubConnect={branchesSummaryConnectAsk({
            connectAction: githubConnectAction,
            connectTarget: githubConnect,
          })}
          githubConnectOutcome={
            pageDataPresentationPending ? undefined : (
              <DesktopConnectStatus
                state={connectState}
                variant={DesktopGitHubConnectSurface.List}
              />
            )
          }
          grouping={serverControls.grouping}
          hasActiveFilters={hasActiveFilters}
          hasCompletePopulation={hasCompletePopulation}
          hasWindow={startDate !== undefined}
          historyListTestId={DESKTOP_BRANCHES_HISTORY_LIST_TEST_ID}
          includePriorityColumn={showPriorityColumn}
          includeProjectColumn={showProjectColumn}
          includeTagsColumn={showTagsColumn}
          isError={isError}
          isPending={pageDataPresentationPending || serverGroupsPending}
          isPlaceholderData={isPlaceholderData}
          items={listRows}
          onCollapsedGroupsChange={handleCollapsedGroupsChange}
          onColumnOrderChange={setColumnOrder}
          onColumnWidthChange={setColumnWidth}
          onGroupingChange={handleGroupingChange}
          onPageChange={setPage}
          onPageSizeChange={handlePageSizeChange}
          onRetry={handleListRetryWithStall}
          onShowAllTime={() => handleDateRangeChange("all")}
          onSort={handleSort}
          page={page}
          pageSize={resolvedPageSize}
          serverGroups={serverGroups}
          sortBy={sortKey}
          sortDir={sortDir}
          stallCta={stallCta}
          stallPhase={stallPhase}
          {...summaryBandProps}
          tableScrollTestId={DESKTOP_BRANCHES_SCROLL_CONTAINER_TEST_ID}
          tagsReadOnly={!isOnline}
          toolbar={toolbarProps}
          total={total}
          totalPages={totalPages}
          visibleColumns={visibleColumns}
        />
      </Profiler>
      {bulkActions.confirmationDialog}
    </div>
  );
}
