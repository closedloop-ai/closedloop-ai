"use client";

import { costFilterIncludesUnknown } from "@repo/api/src/agent-session-filters";
import { SessionsCsvExportMenuItem } from "@repo/app/agents/components/sessions/sessions-csv-export-menu-item";
import { resolveVisibleHiddenCardIds } from "@repo/app/agents/components/sessions/sessions-summary-card-visibility";
import {
  buildSessionSummaryDeltas,
  isSessionComparisonPending,
  shouldSuppressSessionComparison,
} from "@repo/app/agents/lib/session-summary-deltas";
import { applySessionsHostViewChange } from "@repo/app/agents/lib/sessions-host-view-change";
import type { SessionsHostViewState } from "@repo/app/agents/lib/sessions-list-view-adapter";
import { useCallback, useMemo } from "react";
import { SessionsListV2Host } from "@/components/agent-sessions/sessions-list-v2-host";
import type { SessionsSurfaceInput } from "./sessions-surface-input";

export function SessionsV2Page({ input }: { input: SessionsSurfaceInput }) {
  const {
    columnOrder,
    columnWidths,
    dateRange,
    handleTimezoneModeChange,
    timezoneMode,
    effectiveFacetFilters,
    effectivePageIndex,
    errorRecoveryAction,
    facetFilters,
    getIssueHref,
    getSessionHref,
    githubConnectGate,
    groupBy,
    handleScopeChange,
    hasConnectedAgent,
    hasSessionsOutsideWindow,
    hiddenSummaryCards,
    honestLoadingEnabled,
    isListPending,
    isPlaceholderPage,
    isSessionsReadReady,
    isSummaryLoading,
    isSummaryLoadingError,
    items,
    listReadState,
    listFilters,
    markPageReset,
    onboardingAction,
    onGroupedViewChange,
    pagedSource,
    pageSize,
    projectFacetEnabled,
    replacePage,
    resetView,
    selectedUserId,
    setColumnOrder,
    setColumnWidth,
    setGroupBy,
    secondarySorts,
    setScrollContainer,
    setSecondarySorts,
    setSort,
    sortDir,
    sortKey,
    summaryComparisonRead,
    summaryUsage,
    toggleColumn,
    toggleSummaryCard,
    total,
    viewMemory,
    visibleColumns,
  } = input;

  const hiddenSummaryCardIds = resolveVisibleHiddenCardIds(
    true,
    hiddenSummaryCards
  );
  const summaryDeltas = buildSessionSummaryDeltas({
    comparisonV2Enabled: true,
    current: summaryUsage,
    dateRange,
    pending: isSessionComparisonPending(summaryComparisonRead),
    suppressed: shouldSuppressSessionComparison(
      summaryComparisonRead,
      honestLoadingEnabled
    ),
  });

  const scopeUserId = selectedUserId;

  const hostView: SessionsHostViewState = useMemo(
    () => ({
      sortKey,
      sortDir,
      secondarySorts,
      groupBy,
      facets: effectiveFacetFilters,
      dateRange,
      scopeUserId,
      search: "",
      visibleColumns,
      page: effectivePageIndex,
    }),
    [
      sortKey,
      sortDir,
      secondarySorts,
      groupBy,
      effectiveFacetFilters,
      dateRange,
      scopeUserId,
      visibleColumns,
      effectivePageIndex,
    ]
  );
  const handleHostViewChange = useCallback(
    (next: SessionsHostViewState) => {
      applySessionsHostViewChange(
        next,
        {
          dateRange,
          facets: effectiveFacetFilters,
          groupBy,
          pageIndex: effectivePageIndex,
          scopeUserId,
          secondarySorts,
          sortDir,
          sortKey,
          visibleColumns,
        },
        {
          markPageReset,
          onScopeChange: handleScopeChange,
          replacePage,
          setGroupBy,
          setSecondarySorts,
          setSort,
          toggleColumn,
        }
      );
    },
    [
      sortKey,
      sortDir,
      secondarySorts,
      groupBy,
      dateRange,
      effectiveFacetFilters,
      scopeUserId,
      visibleColumns,
      effectivePageIndex,
      markPageReset,
      setSecondarySorts,
      setSort,
      setGroupBy,
      handleScopeChange,
      toggleColumn,
      replacePage,
    ]
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <SessionsListV2Host
        columnOrder={columnOrder}
        columnWidths={columnWidths}
        errorRecoveryAction={errorRecoveryAction}
        exportItem={
          isSessionsReadReady ? (
            <SessionsCsvExportMenuItem filters={listFilters} />
          ) : undefined
        }
        getIssueHref={getIssueHref}
        getSessionHref={getSessionHref}
        hasConnectedAgent={hasConnectedAgent}
        hasSessionsOutsideWindow={hasSessionsOutsideWindow}
        hiddenSummaryCards={hiddenSummaryCardIds}
        hostView={hostView}
        isListPending={isListPending}
        isPlaceholderPage={isPlaceholderPage}
        items={items}
        listReadState={listReadState}
        onboardingAction={onboardingAction}
        onColumnOrderChange={setColumnOrder}
        onColumnWidthChange={setColumnWidth}
        onGroupedViewChange={onGroupedViewChange}
        onHostViewChange={handleHostViewChange}
        onResetView={resetView}
        onTimezoneModeChange={handleTimezoneModeChange}
        onToggleSummaryCard={toggleSummaryCard}
        pagedSource={pagedSource}
        pageSize={pageSize}
        projectFacetEnabled={projectFacetEnabled}
        summaryCards={{
          ...githubConnectGate,
          costUnknownActive: costFilterIncludesUnknown(
            facetFilters.costBuckets
          ),
          deltas: summaryDeltas,
          isError: isSummaryLoadingError,
        }}
        summaryIsLoading={isSummaryLoading}
        tableScrollRef={setScrollContainer}
        timezoneMode={timezoneMode}
        total={total}
        usage={summaryUsage}
        viewMemory={viewMemory}
      />
    </div>
  );
}
