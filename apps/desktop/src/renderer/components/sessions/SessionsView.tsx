import { DEFAULT_TABLE_PAGE_SIZE } from "@closedloop-ai/design-system/components/ui/table-page-size-select";
import { costFilterIncludesUnknown } from "@repo/api/src/agent-session-filters";
import { AgentSessionComparisonMode } from "@repo/api/src/types/agent-session-usage-comparison";
import { DESKTOP_SESSION_LIST_QUERY_CAPABILITY } from "@repo/api/src/types/session-list-query-capabilities";
import { renderSessionTagsCell } from "@repo/app/agents/components/sessions/session-tags-cell";
import {
  getSessionsTableLoadingLabel,
  isSessionsReadInitiallyLoading,
} from "@repo/app/agents/components/sessions/sessions-list-loading-labels";
import { resolveVisibleHiddenCardIds } from "@repo/app/agents/components/sessions/sessions-summary-card-visibility";
import { useSessionsFavoritesController } from "@repo/app/agents/components/sessions/use-sessions-favorites-controller";
import { useAgentSessionsDataSource } from "@repo/app/agents/data-source/provider";
import { refetchAsUser } from "@repo/app/agents/hooks/read-initiator";
import {
  useAgentSessionAnalytics,
  useAgentSessionsPageData,
  useCancelAgentSessionsPageData,
} from "@repo/app/agents/hooks/use-agent-sessions";
import { useSessionsGroupedView } from "@repo/app/agents/hooks/use-agent-sessions-keyset-groups";
import { useSessionsViewState } from "@repo/app/agents/hooks/use-sessions-view-state";
import { hasAnyActiveSessionFacet } from "@repo/app/agents/lib/session-filter-adapter";
import { isSessionComparisonPending } from "@repo/app/agents/lib/session-summary-deltas";
import { SESSIONS_SEARCH_PARAM } from "@repo/app/agents/lib/session-url-scope-params";
import { useSharedDateRange } from "@repo/app/shared/hooks/use-shared-date-range";
import { useSharedTimezoneMode } from "@repo/app/shared/hooks/use-shared-timezone-mode";
import {
  DEFAULT_DATE_RANGE,
  dateRangeToLookbackDays,
  getStableDateWindowForRange,
} from "@repo/app/shared/lib/format-utils";
import { gateRestoredRead } from "@repo/app/shared/query/gate-restored-read";
import { useSearchParamsValue } from "@repo/navigation/use-search-params-value";
import { keepPreviousData } from "@tanstack/react-query";
import { useCallback } from "react";
import { LOCAL_SESSION_SOURCE_STATUSES } from "../../../shared/local-session-source-status";
import { RendererRenderView } from "../../../shared/render-commit-event";
import { isBootImportSettled } from "../../hooks/ingest-progress-terminal";
import { isDesktopCloudPrimaryAgentSessionsDataSource } from "../../shared-agent-sessions/desktop-agent-sessions-data-source";
import { DesktopAppCoreMode } from "../../shared-agent-sessions/desktop-app-core-mode";
import { useDesktopAppCoreMode } from "../../shared-agent-sessions/desktop-app-core-provider";
import { useDesktopAuth } from "../../shared-agent-sessions/desktop-auth-provider";
import { isDesktopAuthSignedOut } from "../../shared-agent-sessions/desktop-auth-signed-out";
import { resolveDesktopSessionsSourcePresentation } from "../../shared-agent-sessions/desktop-sessions-source-presentation";
import { resolveDesktopSessionsCapabilityPresentation } from "./desktop-sessions-capability-presentation";
import { useSessionsExportItem } from "./sessions-csv-export-availability";
import { buildSessionsPageDataFilters } from "./sessions-page-data-filters";
import { renderSessionsRecoveryAction } from "./sessions-recovery-affordance";
import {
  buildSessionsRenderModel,
  canFetchSessionsAuxiliaryData,
  needsAnalyticsRepositoryFallback,
} from "./sessions-render-model";
import {
  deriveSessionsAvailability,
  resolveLocalSummaryCardsProps,
  resolveSummaryCardsErrored,
  useSessionsImportProgress,
} from "./sessions-summary-cards-state";
import {
  resolveSessionSummaryDeltas,
  sessionSummaryScopeKey,
  useSessionComparisonSuppressed,
} from "./sessions-summary-comparison";
import type { DesktopSessionsSurfaceInput } from "./sessions-surface-input";
import {
  areTransientRetriesExhausted,
  classifyListReadErrorState,
  readUsageErrorFlags,
  useUsageTransientRecovery,
} from "./sessions-transient-read-state";
import { SessionsV2View } from "./sessions-v2-view";
import {
  buildFacetQuery,
  getMetricDataRefreshingState,
  resolveDesktopSessionsListReadState,
} from "./sessions-view-read-state";
import {
  hasCurrentListData,
  useDesktopHasConnectedAgent,
  useDesktopSessionsOutsideWindow,
} from "./sessions-view-signals";
import {
  collapseStartingWhenDataHeld,
  getSessionsDisplayState,
  isSessionsSourceStarting,
  useLocalSessionSourceStatus,
  useSessionsReadGate,
} from "./sessions-view-source-status";
import { useDesktopLinkedEntityColumns } from "./use-desktop-linked-entity-columns";
import { useDesktopSessionsCustomFieldsController } from "./use-desktop-sessions-custom-fields-controller";
import {
  buildSessionsKeysetFilters,
  useDesktopSessionsKeysetList,
} from "./use-desktop-sessions-keyset-list";
import { useDesktopSessionsListParams } from "./use-desktop-sessions-list-params";
import { useLocalAgentSessionUsage } from "./use-local-agent-session-usage";
import {
  resolveSessionsListCause,
  type SessionsListCauseInputs,
  useRenderCommitInstrumentation,
} from "./use-render-commit-instrumentation";
import { useSessionsListDeadEndTelemetry } from "./use-sessions-dead-end-telemetry";
import { useSessionsListRecovery } from "./use-sessions-list-recovery";

export function SessionsView({
  isActive = true,
}: Readonly<{ isActive?: boolean }> = {}) {
  const searchParams = useSearchParamsValue();
  const search = searchParams.get(SESSIONS_SEARCH_PARAM)?.trim() || undefined;
  const {
    dateRange,
    setDateRange,
    isPending: isDateRangePending,
  } = useSharedDateRange("desktop");

  const { timezoneMode, setTimezoneMode, isTimezoneModeReady } =
    useSharedTimezoneMode("desktop");

  const coachingLookbackDays = dateRangeToLookbackDays(dateRange);
  const {
    sortKey,
    sortDir,
    isViewReady,
    visibleColumns,
    columnOrder,
    setColumnOrder,
    columnWidths,
    setColumnWidth,
    secondarySorts,
    setSecondarySorts,
    setSort,
    toggleColumn,
    hiddenSummaryCards,
    toggleSummaryCard,
    rememberedStore,
  } = useSessionsViewState("sessions:desktop");
  const { status: localSessionSourceStatus, recheck: recheckLocalSource } =
    useLocalSessionSourceStatus();
  const canReadLocalSessions =
    localSessionSourceStatus === LOCAL_SESSION_SOURCE_STATUSES.ready;

  const mode = useDesktopAppCoreMode();
  const isCloudMode = mode === DesktopAppCoreMode.Cloud;

  const ingestProgress = useSessionsImportProgress(
    isCloudMode ||
      canReadLocalSessions ||
      localSessionSourceStatus === LOCAL_SESSION_SOURCE_STATUSES.starting
  );

  const ingestSettled = isBootImportSettled(ingestProgress);

  const canReadSessions = useSessionsReadGate({
    isCloudMode,
    canReadLocalSessions,
    ingestSettled,
  });

  const { state: authState } = useDesktopAuth();
  const isAuthenticated = !isDesktopAuthSignedOut(authState.status);

  const sessionsDataSource = useAgentSessionsDataSource();
  const sourcePrecedenceActive =
    isDesktopCloudPrimaryAgentSessionsDataSource(sessionsDataSource);

  const hasConnectedAgent = useDesktopHasConnectedAgent(isCloudMode);
  const {
    facetFilters,
    groupBy,
    handleDateRangeChange,
    handleFiltersChange,
    handleScopeChange,
    handleSort,
    replaceListParams,
    resetView,
    setFacetFilters,
    setGroupBy,
    setPage,
    viewMemory,
  } = useDesktopSessionsListParams({
    rememberedStore,
    searchParam: SESSIONS_SEARCH_PARAM,
    setDateRange,
    setSort,
  });

  const { startDate, endDate } = getStableDateWindowForRange(
    dateRange,
    timezoneMode
  );

  const facetQuery = buildFacetQuery(facetFilters);

  const pageDataFilters = buildSessionsPageDataFilters({
    comparison: { comparison: AgentSessionComparisonMode.Prior },
    endDate,
    facetQuery,
    // ISS-13035: the cloud list route narrows by the term.
    listSearch: search,

    pageSize: DEFAULT_TABLE_PAGE_SIZE,
    search,
    sortDir,
    sortKey,
    startDate,
  });

  const isPageDataScopeReady =
    isActive && isViewReady && isTimezoneModeReady && !isDateRangePending;
  const canReadPageData = canReadSessions && isPageDataScopeReady;

  const sessionsExportItem = useSessionsExportItem({
    endDate,
    facetQuery,
    isAuthenticated,
    isCloudMode,
    isViewReady,
    startDate,
  });
  const hiddenSummaryCardIds = resolveVisibleHiddenCardIds(
    true,
    hiddenSummaryCards
  );
  const pageDataQuery = useAgentSessionsPageData(pageDataFilters, {
    enabled: canReadPageData,
    placeholderData: keepPreviousData,
  });

  const [groupedView, handleGroupedViewChange] = useSessionsGroupedView(
    groupBy,
    viewMemory
  );
  const keysetList = useDesktopSessionsKeysetList({
    enabled: canReadPageData,
    groupedView,
    filters: buildSessionsKeysetFilters({
      pageDataFilters,
      secondarySorts,
      sortDir,
      sortKey,
    }),
    isScopeReady: isPageDataScopeReady,
  });

  const refetchPageDataQuery = pageDataQuery.refetch;
  const refetchWalk = keysetList.walk.refetch;
  const refetchPageDataAsUser = useCallback(
    () =>
      refetchAsUser(() =>
        Promise.all([refetchPageDataQuery(), Promise.resolve(refetchWalk())])
      ),
    [refetchPageDataQuery, refetchWalk]
  );

  const { data: gatedPageData } = gateRestoredRead(
    isPageDataScopeReady,
    pageDataQuery
  );
  const {
    isPaginationTotalKnown,
    isPopulationComplete,
    useCloudCapabilityDefaults,
  } = resolveDesktopSessionsSourcePresentation({
    sourcePrecedenceActive,
    sourceState: keysetList.sourceState,
  });
  const isListTotalKnown = isPaginationTotalKnown && keysetList.isTotalKnown;

  const isPageDataPending = isSessionsReadInitiallyLoading({
    isViewReady: isPageDataScopeReady,
    isListLoading: pageDataQuery.isLoading,
  });
  const isListPending = isSessionsReadInitiallyLoading({
    isViewReady: isPageDataScopeReady,
    isListLoading: keysetList.read.isLoading,
  });

  const cancelPageDataRead = useCancelAgentSessionsPageData(pageDataFilters);

  const gatedComparisonRead = {
    ...pageDataQuery,
    isPending: isPageDataPending,
  };
  const comparisonSuppressed = useSessionComparisonSuppressed({
    honestLoadingEnabled: true,
    read: gatedComparisonRead,
    summaryScopeKey: sessionSummaryScopeKey(pageDataFilters),
  });

  const sessionsQuery = keysetList.read;

  const transientRetriesExhausted = areTransientRetriesExhausted({
    isError: pageDataQuery.isError,
    fetchStatus: pageDataQuery.fetchStatus,
    failureCount: pageDataQuery.failureCount,
  });

  const usageErrorFlags = readUsageErrorFlags(gatedPageData);

  const { usageRecoveryExhausted } = useUsageTransientRecovery({
    readGateOpen: canReadPageData,
    usageError: usageErrorFlags.usageError,
    usageErrorTransient: usageErrorFlags.usageErrorTransient,
    refetch: pageDataQuery.refetch,
  });
  const {
    isListErrorTransient,
    isListErrorTransientSource,
    metricReadErrored,
    transientReadWithoutUsage,
  } = classifyListReadErrorState({
    isListError: pageDataQuery.isError,
    listError: pageDataQuery.error,
    usageError: usageErrorFlags.usageError,
    hasSummaryUsage: usageErrorFlags.hasSummaryUsage,
    usageErrorTransient: usageErrorFlags.usageErrorTransient,
    transientRetriesExhausted,
    usageRecoveryExhausted,
  });

  const canFetchAuxiliaryData = canFetchSessionsAuxiliaryData({
    canReadSessions: canReadPageData,
    hasSessionsData: Boolean(sessionsQuery.data),
    isFetching: sessionsQuery.isFetching,
    isPlaceholderData: sessionsQuery.isPlaceholderData,
  });

  const summaryUsage = gatedPageData?.usage;

  const summaryDeltas = resolveSessionSummaryDeltas({
    dateRange,

    pending: isSessionComparisonPending(gatedComparisonRead),
    suppressed: comparisonSuppressed,
    usage: summaryUsage,
  });
  const metricUsageQuery = pageDataQuery;

  const localFallbackReadEnabled =
    isCloudMode &&
    canReadPageData &&
    (canFetchAuxiliaryData || metricReadErrored);

  const localSummaryUsageQuery = useLocalAgentSessionUsage(
    { ...facetQuery, endDate, search, startDate },
    { enabled: localFallbackReadEnabled }
  );
  const localSummaryCards = resolveLocalSummaryCardsProps({
    isCloudMode,
    canFetchAuxiliaryData,
    localUsageData: localSummaryUsageQuery.data,
    localUsageIsError: localSummaryUsageQuery.isError,
    ingestProgress,
  });

  const analyticsQuery = useAgentSessionAnalytics(
    { endDate, search, startDate },
    {
      enabled:
        canFetchAuxiliaryData && needsAnalyticsRepositoryFallback(summaryUsage),
      placeholderData: keepPreviousData,
    }
  );

  const hasActiveSessionFilters =
    dateRange !== DEFAULT_DATE_RANGE ||
    Boolean(search) ||
    hasAnyActiveSessionFacet(facetFilters);

  const rawDisplayState = isCloudMode
    ? "ready"
    : getSessionsDisplayState(localSessionSourceStatus);

  const hasSettledListData = hasCurrentListData({
    isPlaceholderData: sessionsQuery.isPlaceholderData,
    list: sessionsQuery.data,
  });
  const displayState = collapseStartingWhenDataHeld({
    rawDisplayState,
    hasHeldListData: hasSettledListData,
    ingestSettled,
  });
  const renderModel = buildSessionsRenderModel({
    canReadSessions: canReadPageData,
    displayState,
    isListError: sessionsQuery.isError,
    isListLoading: isListPending,
    isListLoadingError: sessionsQuery.isLoadingError,
    isPlaceholderData: sessionsQuery.isPlaceholderData,
    isPopulationComplete,
    isPaginationTotalKnown: isListTotalKnown,
    sessionsData: sessionsQuery.data,
    facetUsage: summaryUsage,
    repositoryBreakdown: analyticsQuery.data?.byRepository,
  });
  const isListRefreshingWithPreviousData =
    sessionsQuery.isPlaceholderData && sessionsQuery.isFetching;

  const {
    hasCustomFieldOperands,
    hasLinkedEntityOperands,
    hasTagOperands,
    showPriorityColumn,
  } = resolveDesktopSessionsCapabilityPresentation({
    isCloudMode,
    items: renderModel.sessions,
    sourceSupportsPriority: sessionsDataSource.updatePriority !== undefined,
    sourcePrecedenceActive,
    useCloudCapabilityDefaults,
  });
  const linkedEntityColumns = useDesktopLinkedEntityColumns(
    hasLinkedEntityOperands,
    authState
  );

  const desktopCustomFields = useDesktopSessionsCustomFieldsController(
    hasCustomFieldOperands,
    renderModel.sessions
  );
  const renderTags = optionalSessionsValue(
    hasTagOperands,
    renderSessionTagsCell
  );

  const desktopFavorites = useSessionsFavoritesController(isCloudMode);

  const renderCommitInputs: SessionsListCauseInputs = {
    loadedPages: keysetList.walk.loadedVersion,
    search,
    statuses: facetFilters.statuses,
    repositories: facetFilters.repositories,
    sortKey,
    sortDir,
    dateRange: String(dateRange),
    isBackgroundRefetch: isListRefreshingWithPreviousData,
  };
  const onRenderCommit = useRenderCommitInstrumentation({
    view: RendererRenderView.SessionsList,
    itemCount: renderModel.sessions.length,
    causeInputs: renderCommitInputs,
    resolveCause: resolveSessionsListCause,
  });
  const tableLoadingLabel = getSessionsTableLoadingLabel({
    hasData: renderModel.hasRenderableData,

    isInitialLoading: isListPending,
    isRefreshingWithPreviousData: isListRefreshingWithPreviousData,
    isSourceStarting: isSessionsSourceStarting(displayState),
    search,
  });
  const isMetricDataRefreshing = getMetricDataRefreshingState({
    canFetchAuxiliaryData,
    hasData: Boolean(summaryUsage),
    isError: metricReadErrored,
    isFetching: metricUsageQuery.isFetching,
    isPlaceholderData: metricUsageQuery.isPlaceholderData,
  });

  const areSummaryCardsLoading =
    displayState === "starting" || isPageDataPending || isMetricDataRefreshing;
  const areSummaryCardsErrored = resolveSummaryCardsErrored({
    displayState,
    metricReadErrored,
    hasSummaryUsage: summaryUsage !== undefined,
  });
  const outsideWindowProbe = useDesktopSessionsOutsideWindow({
    dateRange,
    facetFilters,
    hasSettledListData,
    knownTotal: renderModel.knownTotal,
    search,
  });

  const {
    isUnavailable: isSessionsUnavailable,
    isSyncing: isSessionsSyncing,
    isTableLoading: isListTableLoading,
  } = deriveSessionsAvailability({
    displayState,
    isListError: sessionsQuery.isError,
    isListErrorTransient,
    isListErrorTransientSource,
    isListLoadingError: sessionsQuery.isLoadingError,

    isListLoading: sessionsQuery.isLoading,
  });

  const isSessionsTableLoading =
    isListTableLoading || outsideWindowProbe.isPending;
  const hasRenderableData =
    renderModel.hasRenderableData && !outsideWindowProbe.isPending;

  const isBlockingLoad =
    isSessionsTableLoading && !hasRenderableData && !isSessionsUnavailable;

  const {
    handleClearFilters,
    handleClearFiltersAndReload,
    handleRetry,
    stallPhase,
  } = useSessionsListRecovery({
    cancelPageDataRead,
    isBlockingLoad,

    isListScopeDefault: !hasActiveSessionFilters,
    isPageDataFetching: pageDataQuery.isFetching || keysetList.walk.isFetching,
    recheckLocalSource,
    refetchPageData: refetchPageDataAsUser,
    replaceListParams,
    searchParam: SESSIONS_SEARCH_PARAM,
    setDateRange,
    setFacetFilters,
  });
  const sessionsEmptySignals = {
    hasActiveFilters:
      hasActiveSessionFilters ||
      outsideWindowProbe.hasSessionsOutsideWindow === true,
    isUnavailable: isSessionsUnavailable,
  };

  const {
    onRetry: handleTrackedRetry,
    onClearFiltersAndReload: handleTrackedRecovery,
  } = useSessionsListDeadEndTelemetry({
    emptySignals: sessionsEmptySignals,
    hasLoadingLabel: Boolean(tableLoadingLabel),
    hasRenderableData,
    isActive,
    isSyncing: isSessionsSyncing,
    isTableLoading: isSessionsTableLoading,
    listError: pageDataQuery.error,
    onClearFiltersAndReload: handleClearFiltersAndReload,
    onRetry: handleRetry,
    stallPhase,
    visibleRowCount: renderModel.sessions.length,
  });

  const input: DesktopSessionsSurfaceInput = {
    coachingLookbackDays,
    columnOrder,
    columnWidths,
    customFields: desktopCustomFields,
    dateRange,
    emptySignals: sessionsEmptySignals,
    errorRecoveryAction: renderSessionsRecoveryAction(handleTrackedRecovery),
    facetFilters,
    favorites: desktopFavorites,
    getIssueHref: linkedEntityColumns.getIssueHref,
    groupBy,
    handleClearFilters,
    handleDateRangeChange,
    handleFiltersChange,
    handleRetry: handleTrackedRetry,
    handleTimezoneModeChange: setTimezoneMode,
    timezoneMode,
    handleScopeChange,
    handleSort,
    hasConnectedAgent,
    hasRenderableData: renderModel.hasRenderableData,
    hasSessionsOutsideWindow: outsideWindowProbe.hasSessionsOutsideWindow,
    hiddenSummaryCardIds,
    hiddenSummaryCards,
    isAuthenticated,
    isDateRangeSettled: !isDateRangePending,
    isListPlaceholderPage: sessionsQuery.isPlaceholderData,
    maxSortRules: DESKTOP_SESSION_LIST_QUERY_CAPABILITY.maxSortRules,
    listReadState: resolveDesktopSessionsListReadState({
      isUnavailable: isSessionsUnavailable,
      readState: renderModel.readState,
    }),
    isSessionsSyncing,
    isSessionsTableLoading,
    isSummaryLoading: areSummaryCardsLoading,
    items: renderModel.sessions,
    onColumnOrderChange: setColumnOrder,
    onColumnWidthChange: setColumnWidth,
    onGroupedViewChange: handleGroupedViewChange,
    onRenderCommit,

    page: 0,
    pagedSource: keysetList.walk,
    renderTags,
    resetView,
    sessionsExportItem,
    setGroupBy,
    setPage,
    showLinkedEntityColumns: linkedEntityColumns.showLinkedEntityColumns,
    showPriorityColumn,
    search,
    secondarySorts,
    setSecondarySorts,
    setSort,
    sortDir,
    sortKey,
    stallPhase,
    summaryCards: {
      alwaysAvailableLoading: localSummaryCards.alwaysAvailableLoading,

      costUnknownActive: costFilterIncludesUnknown(facetFilters.costBuckets),
      couldNotImportLabel: localSummaryCards.couldNotImportLabel,
      deltas: summaryDeltas,
      importInProgress: localSummaryCards.importInProgress,
      isError: areSummaryCardsErrored,
      isLocalError: localSummaryCards.isLocalError,
      localUsage: localSummaryCards.localUsage,
      transientRecovering: transientReadWithoutUsage,
    },

    summaryUsage,
    tableLoadingLabel,
    toggleColumn,
    toggleSummaryCard,
    total: renderModel.total,
    usage: renderModel.usage,
    viewMemory,
    visibleColumns,
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <SessionsV2View input={input} />
      {keysetList.sources}
    </div>
  );
}

function optionalSessionsValue<T>(
  hasOperand: boolean,
  value: T
): T | undefined {
  return hasOperand ? value : undefined;
}
