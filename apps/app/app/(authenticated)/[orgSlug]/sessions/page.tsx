"use client";

import type {
  AgentSessionListItem,
  SessionLinkedArtifact,
} from "@repo/api/src/types/agent-session";
import { AgentSessionComparisonMode } from "@repo/api/src/types/agent-session-usage-comparison";
import { OnboardingAnalyticsPageName } from "@repo/api/src/types/onboarding-analytics";
import { resolveSessionsNonWindowFiltersActive } from "@repo/app/agents/components/sessions/sessions-list-surface-model";
import { SessionsRecoveryAction } from "@repo/app/agents/components/sessions/sessions-recovery-action";
import { useAgentSessionUsage } from "@repo/app/agents/hooks/use-agent-sessions";
import {
  useAgentSessionsKeysetRead,
  useSessionsGroupedView,
} from "@repo/app/agents/hooks/use-agent-sessions-keyset-groups";
import { useHasConnectedAgent } from "@repo/app/agents/hooks/use-has-connected-agent";
import { useSessionsReplacePage } from "@repo/app/agents/hooks/use-sessions-list-url-writers";
import { useSessionsOutsideWindow } from "@repo/app/agents/hooks/use-sessions-outside-window";
import { useSessionsRememberedView } from "@repo/app/agents/hooks/use-sessions-remembered-view";
import { useSessionsRosterUniverses } from "@repo/app/agents/hooks/use-sessions-roster-universes";
import { useSessionsViewState } from "@repo/app/agents/hooks/use-sessions-view-state";
import type { SessionSortDir } from "@repo/app/agents/lib/session-sort-group";
import {
  type SessionSortKey,
  toSessionSortRuleParams,
} from "@repo/app/agents/lib/session-sort-group";
import { SESSIONS_SELECTED_USER_PARAM } from "@repo/app/agents/lib/session-url-scope-params";
import { buildSessionSummaryUsageFilters } from "@repo/app/agents/lib/session-usage-filters";
import {
  resolveSessionsActiveRefetchInterval,
  SESSIONS_SUMMARY_ACTIVE_REFETCH_INTERVAL_MS,
} from "@repo/app/agents/lib/sessions-active-refetch";
import { resolveSessionsListReadModel } from "@repo/app/agents/lib/sessions-list-read-state";
import {
  getDocumentTypeRoute,
  withOrgSlug,
} from "@repo/app/documents/lib/document-navigation";
import { useFeatureFlagEnabled } from "@repo/app/shared/feature-flags/use-feature-flag-enabled";
import { useDocumentTitle } from "@repo/app/shared/hooks/use-document-title";
import { useSharedTimezoneMode } from "@repo/app/shared/hooks/use-shared-timezone-mode";
import {
  SESSIONS_BRANCHES_TAB_TITLES_FEATURE_FLAG_KEY,
  SESSIONS_PROJECT_FACET_FEATURE_FLAG_KEY,
} from "@repo/app/shared/lib/feature-flags";
import { getStableDateWindowForRange } from "@repo/app/shared/lib/format-utils";
import { isSummaryMetricsLoading } from "@repo/app/shared/lib/summary-metrics-loading";
import { usePageViewedEvent } from "@repo/app/shared/observability/use-page-viewed-event";
import { gateRestoredRead } from "@repo/app/shared/query/gate-restored-read";
import { useQueryFreshnessGroup } from "@repo/app/shared/query/use-query-freshness-group";
import { Button } from "@repo/design-system/components/ui/button";
import type { SortDirection } from "@repo/design-system/components/ui/sortable-column-header";
import { DEFAULT_TABLE_PAGE_SIZE } from "@repo/design-system/components/ui/table-page-size-select";
import { Link } from "@repo/navigation/link";
import { useSearchParamsValue } from "@repo/navigation/use-search-params-value";
import { keepPreviousData } from "@tanstack/react-query";
import { useCallback, useMemo, useState } from "react";
import { Header } from "@/app/(authenticated)/components/header";
import {
  useSessionsEffectiveDateRange,
  useSessionsHistoryScroll,
  useSessionsPageReset,
} from "@/app/(authenticated)/sessions-route-state";
import { useOrgSlug } from "@/hooks/use-org-slug";
import {
  applyProjectFacetGate,
  resolveSessionsScopeState,
} from "./sessions-page-scope";
import { useSessionsGitHubConnectGate } from "./sessions-summary-cards-with-github-connect";
import type { SessionsSurfaceInput } from "./sessions-surface-input";
import { SessionsV2Page } from "./sessions-v2-page";
import { useSessionsListUrlWriters } from "./use-sessions-list-url-writers";

export default function SessionsPage() {
  const tabTitlesEnabled = useFeatureFlagEnabled(
    SESSIONS_BRANCHES_TAB_TITLES_FEATURE_FLAG_KEY
  );
  useDocumentTitle(tabTitlesEnabled ? "Sessions" : null);
  usePageViewedEvent(OnboardingAnalyticsPageName.Sessions);
  const orgSlug = useOrgSlug();
  const searchParams = useSearchParamsValue();
  const projectFacetEnabled = useFeatureFlagEnabled(
    SESSIONS_PROJECT_FACET_FEATURE_FLAG_KEY
  );

  const githubConnectGate = useSessionsGitHubConnectGate();
  const buildIssueHref = useCallback(
    (artifact: SessionLinkedArtifact) =>
      withOrgSlug(
        orgSlug,
        getDocumentTypeRoute(artifact.documentType, artifact.slug)
      ),
    [orgSlug]
  );
  const getSessionHref = useCallback(
    (item: AgentSessionListItem) => `/${orgSlug}/sessions/${item.id}`,
    [orgSlug]
  );
  const [scrollContainer, setScrollContainer] = useState<HTMLElement | null>(
    null
  );
  const { markPageReset } = useSessionsPageReset({ urlPageIndex: 0 });
  const {
    sortKey,
    sortDir,
    secondarySorts,
    setSecondarySorts,
    dateRange: savedDateRange,
    isViewReady,
    visibleColumns,
    columnOrder,
    setColumnOrder,
    columnWidths,
    setColumnWidth,
    setSort,
    setDateRange,
    toggleColumn,
    hiddenSummaryCards,
    toggleSummaryCard,
    rememberedStore,
  } = useSessionsViewState("sessions:web");
  const rosterUniverses = useSessionsRosterUniverses(rememberedStore);
  const {
    facetFilters,
    groupBy,
    replaceListParams,
    resetView,
    scopeUserId: selectedUserId,
    setFacetFilters,
    setGroupBy,
    viewMemory,
  } = useSessionsRememberedView({
    ownerScope: true,
    store: rememberedStore,
    universes: rosterUniverses,
  });
  const querySortKey = sortKey;
  const querySecondarySorts = secondarySorts;

  const dateRange = useSessionsEffectiveDateRange({
    isViewReady,
    savedRange: savedDateRange,
    searchParams,
  });

  const effectiveFacetFilters = useMemo(
    () => applyProjectFacetGate(facetFilters, projectFacetEnabled),
    [facetFilters, projectFacetEnabled]
  );

  const { timezoneMode, setTimezoneMode, isTimezoneModeReady } =
    useSharedTimezoneMode("sessions:web");
  const isSessionsReadReady = isViewReady && isTimezoneModeReady;

  const { startDate, endDate } = getStableDateWindowForRange(
    dateRange,
    timezoneMode
  );

  const summaryUsageFilters = useMemo(
    () =>
      buildSessionSummaryUsageFilters({
        comparison: AgentSessionComparisonMode.Prior,
        endDate,
        startDate,
        userId: selectedUserId ?? undefined,
        statuses: facetFilters.statuses,
        userIds: facetFilters.userIds,
        repositories: facetFilters.repositories,
        harnesses: facetFilters.harnesses,
        models: facetFilters.models,
        autonomyTiers: facetFilters.autonomyTiers,
        costBuckets: facetFilters.costBuckets,
        changePresence: facetFilters.changePresence,
        prAssociation: facetFilters.prAssociation,
        projectIds: effectiveFacetFilters.projectIds,
      }),
    [startDate, endDate, facetFilters, effectiveFacetFilters, selectedUserId]
  );

  const listFilters = useMemo(
    () => ({
      endDate,
      startDate,
      statuses: facetFilters.statuses,
      userIds: facetFilters.userIds,
      repositories: facetFilters.repositories,
      harnesses: facetFilters.harnesses,
      models: facetFilters.models,
      autonomyTiers: facetFilters.autonomyTiers,
      costBuckets: facetFilters.costBuckets,
      changePresence: facetFilters.changePresence,
      prAssociation: facetFilters.prAssociation,
      projectIds: effectiveFacetFilters.projectIds,
      userId: selectedUserId ?? undefined,
      ...(querySortKey ? { sortBy: querySortKey, sortDir } : {}),
      ...(querySortKey && querySecondarySorts.length > 0
        ? {
            sorts: toSessionSortRuleParams([
              { direction: sortDir, fieldId: querySortKey },
              ...querySecondarySorts,
            ]),
          }
        : {}),
    }),
    [
      startDate,
      endDate,
      facetFilters,
      effectiveFacetFilters,
      selectedUserId,
      querySortKey,
      sortDir,
      querySecondarySorts,
    ]
  );

  const [groupedView, handleGroupedViewChange] = useSessionsGroupedView(
    groupBy,
    viewMemory
  );
  const { walk: sessionsWalk, sources: groupSources } =
    useAgentSessionsKeysetRead(listFilters, {
      enabled: isSessionsReadReady,
      groupedView,
      limit: DEFAULT_TABLE_PAGE_SIZE,
      refetchInterval: ({ data, status }) =>
        resolveSessionsActiveRefetchInterval({
          enabled: true,
          items: data?.pages.flatMap((page) => page.items),
          status,
        }),
      refetchIntervalInBackground: false,
    });
  const summaryUsageQuery = useAgentSessionUsage(summaryUsageFilters, {
    enabled: isSessionsReadReady,
    placeholderData: keepPreviousData,
    refetchInterval: (query) =>
      resolveSessionsActiveRefetchInterval({
        enabled: true,
        intervalMs: SESSIONS_SUMMARY_ACTIVE_REFETCH_INTERVAL_MS,
        items: sessionsWalk.rows,
        status: query.state.status,
      }),
    refetchIntervalInBackground: false,
  });
  const { data: listRows, isPending: isListPending } = gateRestoredRead(
    isSessionsReadReady,
    {
      data: sessionsWalk.hasData ? sessionsWalk.rows : undefined,
      isPending: !(sessionsWalk.hasData || sessionsWalk.isError),
    }
  );
  const { data: summaryUsage, isPending: isSummaryPending } = gateRestoredRead(
    isSessionsReadReady,
    summaryUsageQuery
  );
  const gatedSummaryRead = {
    ...summaryUsageQuery,
    isPending: isSummaryPending,
  };
  const isSummaryLoading = isSummaryMetricsLoading({
    isPending: isSummaryPending,
    isServingPreviousScope: summaryUsageQuery.isPlaceholderData,
  });
  const items = listRows ?? [];
  const listReadModel = resolveSessionsListReadModel({
    canRead: isSessionsReadReady,
    hasData: listRows !== undefined,
    isError: sessionsWalk.isError,
    isLoading: isListPending || sessionsWalk.isLoading,
    isLoadingError: sessionsWalk.isError && !sessionsWalk.hasData,
    isPlaceholderData: false,
    knownTotal:
      listRows === undefined ? undefined : (sessionsWalk.total ?? undefined),
    rowCount: items.length,
  });
  const knownTotal = listReadModel.totalRows;
  const total = knownTotal ?? 0;
  const replacePage = useSessionsReplacePage(replaceListParams);

  useQueryFreshnessGroup(
    isSessionsReadReady ? [sessionsWalk, summaryUsageQuery] : []
  );
  const handleSort = (column: string, direction: SortDirection) => {
    markPageReset();
    setSort(column as SessionSortKey, direction as SessionSortDir);
    replacePage(0);
  };
  const {
    handleClearFilters,
    handleDateRangeChange,
    handleFiltersChange,
    handleRemoveSelectedUser,
    handleScopeChange,
  } = useSessionsListUrlWriters({
    facetFilters,
    markPageReset,
    projectFacetEnabled,
    replaceListParams,
    selectedUserParam: SESSIONS_SELECTED_USER_PARAM,
    setDateRange,
    setFacetFilters,
  });

  useSessionsHistoryScroll({
    scrollKey: `org:${orgSlug}:sessions`,
    container: scrollContainer,
    restoreWhen: !isListPending,
    continuation: sessionsWalk.groupedContinuation,
  });

  const { hasActiveFilters, isListScopeDefault, isUsageScopeDefault } =
    resolveSessionsScopeState({
      dateRange,
      effectivePageIndex: 0,
      facetFilters: effectiveFacetFilters,
      selectedUserId,
    });
  const hasConnectedAgentQuery = useHasConnectedAgent({
    enabled:
      sessionsWalk.hasData && listReadModel.hasKnownTotal && knownTotal === 0,
  });
  const outsideWindowProbe = useSessionsOutsideWindow({
    customWindowActive: false,
    dateRange,
    isListSettledEmpty:
      listRows !== undefined && listReadModel.hasKnownTotal && knownTotal === 0,
    otherFiltersActive: resolveSessionsNonWindowFiltersActive({
      facets: effectiveFacetFilters,
      isServerDriven: true,
      scopeUserId: selectedUserId,
      search: "",
    }),
  });
  const refetchSessions = sessionsWalk.refetch;
  const refetchSummaryUsage = summaryUsageQuery.refetch;
  const handleClearFiltersAndReload = useCallback(() => {
    handleClearFilters();
    if (isListScopeDefault) {
      Promise.resolve(refetchSessions()).catch(() => undefined);
    }
    if (isUsageScopeDefault) {
      refetchSummaryUsage().catch(() => undefined);
    }
  }, [
    handleClearFilters,
    isListScopeDefault,
    isUsageScopeDefault,
    refetchSessions,
    refetchSummaryUsage,
  ]);

  const onboardingAction = (
    <Button asChild size="sm">
      <Link href={`/${orgSlug}/settings`}>Connect a compute target</Link>
    </Button>
  );
  const errorRecoveryAction = (
    <SessionsRecoveryAction
      href={`/${orgSlug}/sessions`}
      onClearFilters={handleClearFiltersAndReload}
    />
  );

  const surfaceInput: SessionsSurfaceInput = {
    columnOrder,
    columnWidths,
    dateRange,
    effectiveFacetFilters,
    effectivePageIndex: 0,
    errorRecoveryAction,
    facetFilters,
    getIssueHref: buildIssueHref,
    getSessionHref,
    githubConnectGate,
    groupBy,
    handleClearFilters,
    handleDateRangeChange,
    handleFiltersChange,
    handleRemoveSelectedUser,
    handleScopeChange,
    handleSort,
    handleTimezoneModeChange: setTimezoneMode,
    timezoneMode,
    hasActiveFilters,
    hasConnectedAgent: hasConnectedAgentQuery.data,
    hasSessionsOutsideWindow: outsideWindowProbe.hasSessionsOutsideWindow,
    hiddenSummaryCards,
    honestLoadingEnabled: true,
    isListPending: isListPending || outsideWindowProbe.isPending,
    isListUnavailable: sessionsWalk.isError && !sessionsWalk.hasData,
    isPlaceholderPage: false,
    isSessionsReadReady,
    isSummaryLoading,
    isSummaryLoadingError: summaryUsageQuery.isLoadingError,
    items,
    listReadState: listReadModel.state,
    listFilters,
    markPageReset,
    onboardingAction,
    onGroupedViewChange: handleGroupedViewChange,
    pagedSource: sessionsWalk,
    pageSize: DEFAULT_TABLE_PAGE_SIZE,
    projectFacetEnabled,
    replacePage,
    resetView,
    selectedUserId,
    setColumnOrder,
    setColumnWidth,
    setGroupBy,
    setScrollContainer,
    secondarySorts,
    setSecondarySorts,
    setSort,
    sortDir,
    sortKey,
    summaryComparisonRead: gatedSummaryRead,
    summaryUsage,
    toggleColumn,
    toggleSummaryCard,
    total,
    viewMemory,
    visibleColumns,
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <Header breadcrumbs={[{ label: "Sessions" }]} />
      <SessionsV2Page input={surfaceInput} />
      {groupSources}
    </div>
  );
}
