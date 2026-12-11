"use client";

import { ArtifactDetailTab } from "@repo/api/src/types/artifact-detail-tab";
import { branchListCohortKey } from "@repo/api/src/types/branch-list-cohort";
import { GitHubConnectReturnStatus } from "@repo/api/src/types/github-status";
import {
  getNotificationEntityPath,
  NotificationEntityKind,
} from "@repo/api/src/types/notification-routes";
import { OnboardingAnalyticsPageName } from "@repo/api/src/types/onboarding-analytics";
import { BranchesListSurfaceV2 } from "@repo/app/branches/components/branches-list-surface-v2";
import type { BranchesStallCta } from "@repo/app/branches/components/branches-stall-cta";
import type { BranchesToolbarProps } from "@repo/app/branches/components/branches-toolbar-model";
import { useBranchesRegisteredBulkActions } from "@repo/app/branches/components/use-branches-registered-bulk-actions";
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
import { useBranchesCustomFieldsController } from "@repo/app/branches/hooks/use-branches-custom-fields-controller";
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
import type {
  BranchRowSession,
  BranchRow as RenderBranchRow,
} from "@repo/app/branches/lib/branch-row";
import { adaptBranchRows } from "@repo/app/branches/lib/branch-row-adapter";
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
import {
  useGitHubConnectAction,
  useGitHubConnectHrefTarget,
} from "@repo/app/github/hooks/use-github-connect-action";
import { usePostConnectBackfill } from "@repo/app/github/hooks/use-post-connect-backfill";
import { rumPeriodForRange } from "@repo/app/insights/lib/dashboard-range";
import {
  useFeatureFlagEnabled,
  useFeatureFlagGate,
} from "@repo/app/shared/feature-flags/use-feature-flag-enabled";
import { useDocumentTitle } from "@repo/app/shared/hooks/use-document-title";
import {
  LIST_LOADING_STALL_THRESHOLDS,
  useLoadingStall,
} from "@repo/app/shared/hooks/use-loading-stall";
import { useSharedTimezoneMode } from "@repo/app/shared/hooks/use-shared-timezone-mode";
import {
  ARTIFACT_STATUS_ROOT_ORDER_FEATURE_FLAG_KEY,
  SESSIONS_BRANCHES_TAB_TITLES_FEATURE_FLAG_KEY,
} from "@repo/app/shared/lib/feature-flags";
import {
  type DateRange,
  getStableDateWindowForRange,
} from "@repo/app/shared/lib/format-utils";
import { usePageViewedEvent } from "@repo/app/shared/observability/use-page-viewed-event";
import type { SortDirection } from "@repo/design-system/components/ui/sortable-column-header";
import { useSearchParamsValue } from "@repo/navigation/use-search-params-value";
import { keepPreviousData } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Header } from "@/app/(authenticated)/components/header";
import { useGitHubAuthorizeHref } from "@/hooks/use-github-authorize-href";
import { useOrgSlug } from "@/hooks/use-org-slug";
import { useBranchesListUnavailableMonitor } from "@/lib/branches/branches-list-unavailable-monitor";
import { useRumViewRange } from "@/lib/datadog-rum/view-range";
import { claimPostConnectBackfill } from "@/lib/github-post-connect-backfill";

const SCROLL_CONTAINER_TEST_ID = "branches-scroll-container";
const HISTORY_LIST_TEST_ID = "branches-history-list";

export default function BranchesPage() {
  const tabTitlesEnabled = useFeatureFlagEnabled(
    SESSIONS_BRANCHES_TAB_TITLES_FEATURE_FLAG_KEY
  );
  useDocumentTitle(tabTitlesEnabled ? "Branches" : null);
  usePageViewedEvent(OnboardingAnalyticsPageName.Branches);
  return <BranchesPageContent />;
}

function BranchesPageContent() {
  const orgSlug = useOrgSlug();
  const searchParams = useSearchParamsValue();
  const queryIdentity = useMemo(
    () => ({ cacheScope: `org:${orgSlug}` }),
    [orgSlug]
  );
  const {
    sortKey,
    sortDir,
    dateRange,
    isViewReady,
    visibleColumns,
    hiddenColumns,
    columnOrder,
    setColumnOrder,
    columnWidths,
    setColumnWidth,
    pageSize: savedPageSize,
    setSort,
    setDateRange,
    toggleColumn,
    hiddenSummaryCards,
    toggleSummaryCard,
    remembered,
  } = useBranchViewState("branches:web", true);

  const { timezoneMode, setTimezoneMode, isTimezoneModeReady } =
    useSharedTimezoneMode("branches:web");

  useRumViewRange(isViewReady ? rumPeriodForRange(dateRange) : null);

  const savedViewsStore = useBranchSavedViewsStore("branches:web", true);
  const tagUniverse = useBranchesTagUniverse(remembered, true);
  const serverControls = useUrlSyncedBranchServerState({
    isArrangementSettled: savedViewsStore.isArrangementSettled,
    remembered,
    universes: tagUniverse,
  });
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
      sortDir,
      sortKey,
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
  } = useBranchesPageData(
    pageDataFilters,
    {
      enabled:
        serverControls.isReadReady &&
        statusOrderingGate.isReady &&
        isTimezoneModeReady,
      placeholderData: keepPreviousData,
    },
    queryIdentity
  );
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
        statusOrderingGate.isReady &&
        isTimezoneModeReady &&
        !isError,
      filters: pageDataFilters,
      grouping: serverControls.grouping,
      useOffsetContinuation: continuation !== undefined,
    });
  const listRows = serverGroups?.rows ?? pagedRows;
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
      applyArrangement: serverControls.applyArrangement,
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
  const handleSort = (column: string, direction: SortDirection) => {
    setSort(column as BranchSortKey, direction as BranchSortDir);
    serverControls.setPage(0);
  };

  const handleDateRangeChange = (next: DateRange) => {
    setDateRange(next);
    serverControls.setPage(0);
  };

  const handlePageSizeChange = (nextPageSize: number) => {
    serverControls.setPageSize(nextPageSize);
  };

  useEffect(() => {
    if (!data?.pageInfo || isPlaceholderData) {
      return;
    }
    const repairedPage = data.pageInfo.offset / data.pageInfo.limit;
    if (repairedPage !== serverControls.page) {
      serverControls.setPage(repairedPage);
    }
  }, [data?.pageInfo, isPlaceholderData, serverControls]);

  const getBranchHref = (item: RenderBranchRow) =>
    `/${orgSlug}/branches/${item.id}`;
  const getSessionsHref = (item: RenderBranchRow) =>
    `/${orgSlug}${getNotificationEntityPath({
      kind: NotificationEntityKind.Branch,
      branchId: item.id,
      tab: ArtifactDetailTab.Sessions,
    })}`;
  const getSessionHref = (session: BranchRowSession) =>
    `/${orgSlug}${getNotificationEntityPath({
      kind: NotificationEntityKind.Session,
      sessionId: session.navigableRef,
    })}`;
  const connectHref = useGitHubAuthorizeHref({
    returnTo: `/${orgSlug}/branches`,
  });
  const githubStatus = searchParams.get("github");
  const hasActiveFilters = branchFiltersAreActive(filters);
  useBranchesListUnavailableMonitor({
    hasActiveFilters,
    hasWindow: startDate !== undefined,
    isError,
    isPending: pageDataPresentationPending,
    listError,
    visibleRowCount: pagedRows.length,
  });
  const githubConnect = useGitHubConnectHrefTarget({
    authenticated: true,
    href: connectHref,
  });
  const githubConnectAction = useGitHubConnectAction(true);
  const stallCta: BranchesStallCta = {
    githubConnect,
    signals: resolveBranchesStallCtaSignals(githubConnectAction),
  };

  const [stallRetryToken, setStallRetryToken] = useState(0);
  const bulkActions = useBranchesRegisteredBulkActions(listRows);
  const customFields = useBranchesCustomFieldsController(listRows);
  const retryInFlight = useRef<Promise<unknown> | null>(null);
  const handleRetry = () => {
    if (retryInFlight.current) {
      return retryInFlight.current;
    }
    if (pageDataPresentationPending) {
      return Promise.resolve();
    }
    setStallRetryToken((token) => token + 1);
    const pending = Promise.resolve().then(() => refetch());
    retryInFlight.current = pending;
    return pending.finally(() => {
      retryInFlight.current = null;
    });
  };
  const stallPhase = useLoadingStall(
    pageDataPresentationPending,
    LIST_LOADING_STALL_THRESHOLDS,
    stallRetryToken
  );

  const handleSummaryRetry = () => {
    return refetchAnalytics().catch(() => undefined);
  };

  const claimBackfillStart = useCallback(
    () => claimPostConnectBackfill(orgSlug),
    [orgSlug]
  );
  usePostConnectBackfill({
    claimStart: claimBackfillStart,
    enabled: githubStatus === GitHubConnectReturnStatus.Connected,
  });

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
    githubReturnStatus: githubStatus,
    onSummaryRetry: handleSummaryRetry,
    summaryAnalyticsErrored,
    summaryCards: presentedPageData?.analytics,
    summaryCardsErrored,
    summaryCardsPending: summaryAnalyticsPending,
    summaryCardsReloading: isPlaceholderData,
  };
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-x-hidden">
      <Header breadcrumbs={[{ label: "Branches" }]} />
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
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
          grouping={serverControls.grouping}
          hasActiveFilters={hasActiveFilters}
          hasCompletePopulation={hasCompletePopulation}
          hasWindow={startDate !== undefined}
          historyListTestId={HISTORY_LIST_TEST_ID}
          includePriorityColumn
          includeProjectColumn
          includeTagsColumn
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
          onRetry={handleRetry}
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
          tableScrollTestId={SCROLL_CONTAINER_TEST_ID}
          toolbar={toolbarProps}
          total={total}
          totalPages={totalPages}
          visibleColumns={visibleColumns}
        />
        {bulkActions.confirmationDialog}
      </div>
    </div>
  );
}
