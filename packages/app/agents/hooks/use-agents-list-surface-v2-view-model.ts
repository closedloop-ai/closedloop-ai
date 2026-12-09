"use client";

import {
  deriveListEmptyReason,
  ListEmptyReason,
} from "@repo/api/src/list-empty-state";
import {
  type AgentComponent,
  AgentComponentGroupBy,
  type AgentComponentSortDir,
  type AgentComponentSortKey,
} from "@repo/api/src/types/agent-component";
import type {
  AgentComponentFacetCounts,
  AgentComponentFilters,
} from "@repo/api/src/utils/agent-component-reduce";
import type { SummaryAggregate } from "@repo/api/src/utils/agent-component-summary-aggregate";
import { useCallback, useEffect, useMemo, useRef } from "react";
import { useFeatureFlagEnabledOptional } from "../../shared/feature-flags/use-feature-flag-enabled";
import { useTablePageSizeOptions } from "../../shared/hooks/use-table-page-size-options";
import { CompleteSurfaceState } from "../../shared/lib/complete-surface-contract";
import { AGENTS_SURFACE_HONESTY_FEATURE_FLAG_KEY } from "../../shared/lib/feature-flags";
import { DateRange } from "../../shared/lib/format-utils";
import { shouldRenderListPagination } from "../../shared/lib/list-pagination-visibility";
import type { AgentComponentFiltersUpdate } from "../components/workspace/agent-component-filter-adapter";
import type { AgentsTableGroup } from "../components/workspace/agents-table";
import { useAgentComponentsDataSource } from "../data-source/provider";
import { groupAgentComponentRows } from "../lib/agent-component-sort-group";
import { agentsColumnSortKey } from "../lib/agents-column-sort-keys";
import {
  type AgentsTypeTabValue,
  ALL_TYPES,
  agentsWindowNoun,
  emptyStateMessage,
  hasActiveAgentsFacetOrSearch,
  isHonestAgentsPluginsEmpty,
  pluginHarnessScope,
} from "../lib/agents-empty-state-copy";
import { USAGE_AGENTS_DEFAULT_SORT } from "../lib/agents-saved-view-migration";
import {
  getAgentsPrecedingRangeIso,
  getAgentsRangeStartIso,
} from "../lib/agents-timeframe";
import { useAgentComponentsViewState } from "./use-agent-components-view-state";
import { useAgentsInventoryViewGated } from "./use-agents-inventory-view";
import {
  useAgentsFacetUniverses,
  useAgentsRememberedView,
  useSettledAgentsFacetUniverse,
} from "./use-agents-remembered-view";

type AgentsPersistedView = ReturnType<typeof useAgentComponentsViewState>;

export type AgentsListSurfaceV2ViewModel = {
  readonly state: CompleteSurfaceState;

  readonly activeKindTab: AgentsTypeTabValue;
  readonly onKindTabChange: (value: string) => void;

  readonly filters: AgentComponentFilters;
  readonly onFiltersChange: (next: AgentComponentFilters) => void;
  readonly onFiltersUpdate: (update: AgentComponentFiltersUpdate) => void;
  readonly onClearFilters: () => void;
  readonly facets: AgentComponentFacetCounts;
  readonly timeRange: DateRange;
  readonly onTimeRangeChange: (next: DateRange) => void;

  readonly groupBy: AgentComponentGroupBy;
  readonly onGroupByChange: (next: AgentComponentGroupBy) => void;
  readonly visibleColumns: AgentsPersistedView["visibleColumns"];
  readonly columnOrder: AgentsPersistedView["columnOrder"];
  readonly onColumnOrderChange: AgentsPersistedView["setColumnOrder"];
  readonly onToggleColumn: AgentsPersistedView["toggleColumn"];
  readonly onResetView: () => void;

  readonly metricMode: AgentsPersistedView["metricMode"];
  readonly summaryCurrent: SummaryAggregate;
  readonly summaryPrevious: SummaryAggregate | undefined;
  readonly deltaLabel: string | undefined;

  readonly sortKey: AgentComponentSortKey;
  readonly sortDir: AgentComponentSortDir;
  readonly onSort: (col: string, dir: AgentComponentSortDir) => void;
  readonly onClearSort: () => void;
  readonly tableGroups: AgentsTableGroup[] | undefined;
  readonly flatItems: AgentComponent[];

  readonly emptyMessage: string;

  readonly page: number;
  readonly pageSize: number;
  readonly rowsOnPage: number;
  readonly total: number;
  readonly totalPages: number;
  readonly onPageChange: (page: number) => void;
  readonly onPageSizeChange: (pageSize: number) => void;
  readonly paginationVisible: boolean;
};

export function useAgentsListSurfaceV2ViewModel(
  persistKey: string
): AgentsListSurfaceV2ViewModel {
  const dataSource = useAgentComponentsDataSource();
  const supportsDateWindow = dataSource.honorsDateWindow;

  const [universes, setUniverse] = useAgentsFacetUniverses();
  const viewState = useAgentComponentsViewState(persistKey);
  const remembered = useAgentsRememberedView(viewState, universes);
  const { kind: activeKindTab, timeRange } = remembered.value;

  const { startDate, precedingRange } = useMemo(() => {
    const now = new Date();
    return {
      startDate: getAgentsRangeStartIso(timeRange, now),
      precedingRange: supportsDateWindow
        ? getAgentsPrecedingRangeIso(timeRange, now)
        : undefined,
    };
  }, [timeRange, supportsDateWindow]);

  const deltaLabel = precedingRange
    ? `vs prev ${agentsWindowNoun(timeRange)}`
    : undefined;
  const {
    sortKey,
    sortDir,
    groupBy,
    metricMode,
    visibleColumns,
    columnOrder,
    setColumnOrder,
    setSort,
    toggleColumn,
    setGroupBy,
    isViewReady,
  } = viewState;
  const { pageSize, isReady: isPageSizeReady } = useTablePageSizeOptions(
    viewState.pageSize
  );
  const changePageSize = useCallback(
    (next: number) => {
      viewState.setPageSize(next);
      remembered.changePage(0);
    },
    [viewState.setPageSize, remembered.changePage]
  );

  const control = useMemo(
    () => ({
      filters: remembered.filters,
      onFiltersChange: remembered.changeFilters,
      onPageChange: remembered.changePage,
      page: remembered.page,
    }),
    [
      remembered.filters,
      remembered.changeFilters,
      remembered.changePage,
      remembered.page,
    ]
  );

  const {
    filters,
    handleFiltersChange,
    page,
    setPage,
    total,
    totalPages,
    pageRows,
    facets,
    facetsSettled,
    summary,
    isLoading,
    isError,
  } = useAgentsInventoryViewGated({
    control,
    pageSize,
    precedingRange,
    sortDir,
    sortKey,
    startDate,
    supportsDateWindow,
    isViewReady: isViewReady && isPageSizeReady,
  });
  useSettledAgentsFacetUniverse(setUniverse, facets, facetsSettled);

  const surfaceHonestyEnabled = useFeatureFlagEnabledOptional(
    AGENTS_SURFACE_HONESTY_FEATURE_FLAG_KEY
  );
  const keepRowlessGroupHeaders = !surfaceHonestyEnabled;

  const groups = useMemo(
    () => groupAgentComponentRows(pageRows, groupBy),
    [pageRows, groupBy]
  );

  const isGrouped = groupBy !== AgentComponentGroupBy.None;
  const tableGroups: AgentsTableGroup[] | undefined = isGrouped
    ? groups
        .filter(
          (g) =>
            g.items.length > 0 || (keepRowlessGroupHeaders && g.label !== "")
        )
        .map((g) => ({
          key: g.label || "ungrouped",
          label: g.label,
          items: g.items,
        }))
    : undefined;
  const flatItems: AgentComponent[] = isGrouped
    ? []
    : (groups[0]?.items ?? pageRows);

  const isEmpty = isGrouped
    ? (tableGroups?.every((g) => g.items.length === 0) ?? true)
    : flatItems.length === 0;

  const hasActiveFacetOrSearch = hasActiveAgentsFacetOrSearch(filters);
  const harnessScope = pluginHarnessScope(activeKindTab, filters);
  const isHonestPluginsEmpty = isHonestAgentsPluginsEmpty(
    activeKindTab,
    timeRange,
    filters
  );

  const state = selectAgentsListSurfaceState({
    hasActiveFilters:
      hasActiveFacetOrSearch ||
      activeKindTab !== ALL_TYPES ||
      timeRange !== DateRange.AllTime,
    isEmpty,
    isError,
    isLoading,
  });

  const handleSort = (col: string, dir: AgentComponentSortDir) => {
    setSort(agentsColumnSortKey(col), dir);
  };

  const latestFilters = useRef(filters);
  useEffect(() => {
    latestFilters.current = filters;
  }, [filters]);
  const updateFilters = useCallback(
    (update: AgentComponentFiltersUpdate) => {
      const next = update(latestFilters.current);
      latestFilters.current = next;
      handleFiltersChange(next);
    },
    [handleFiltersChange]
  );

  return {
    activeKindTab,
    columnOrder,
    deltaLabel,
    emptyMessage: emptyStateMessage(
      activeKindTab,
      timeRange,
      hasActiveFacetOrSearch,
      isHonestPluginsEmpty,
      harnessScope
    ),
    facets,
    filters,
    flatItems,
    groupBy,
    metricMode,
    onColumnOrderChange: setColumnOrder,
    onClearFilters: () =>
      updateFilters((current) => ({
        ...current,
        collaborators: [],
        harnesses: [],
        sources: [],
      })),
    onClearSort: () =>
      setSort(
        USAGE_AGENTS_DEFAULT_SORT.sortKey,
        USAGE_AGENTS_DEFAULT_SORT.sortDir
      ),
    onFiltersChange: handleFiltersChange,
    onFiltersUpdate: updateFilters,
    onGroupByChange: setGroupBy,
    onKindTabChange: remembered.selectKind,
    onPageChange: setPage,
    onPageSizeChange: changePageSize,
    onResetView: remembered.resetView,
    onSort: handleSort,
    onTimeRangeChange: remembered.changeTimeRange,
    onToggleColumn: toggleColumn,
    page,
    pageSize,
    paginationVisible: isAgentsPaginationVisible({ state, total }),
    rowsOnPage: pageRows.length,
    sortDir,
    sortKey,
    state,
    summaryCurrent: summary.current,
    summaryPrevious: summary.previous,
    tableGroups,
    timeRange,
    total,
    totalPages,
    visibleColumns,
  };
}

export function selectAgentsListSurfaceState({
  hasActiveFilters,
  isEmpty,
  isError,
  isLoading,
}: {
  hasActiveFilters: boolean;
  isEmpty: boolean;
  isError: boolean;
  isLoading: boolean;
}): CompleteSurfaceState {
  const reason = deriveListEmptyReason({
    hasActiveFilters,
    isUnavailable: isLoading || isError,
  });
  if (reason === ListEmptyReason.Unavailable) {
    return isError ? CompleteSurfaceState.Error : CompleteSurfaceState.Loading;
  }
  if (!isEmpty) {
    return CompleteSurfaceState.Ready;
  }
  return reason === ListEmptyReason.Filtered
    ? CompleteSurfaceState.FilteredEmpty
    : CompleteSurfaceState.GenuineEmpty;
}

export function isAgentsPaginationVisible({
  state,
  total,
}: {
  state: CompleteSurfaceState;
  total: number;
}): boolean {
  return shouldRenderListPagination({
    hasPageableRows: state === CompleteSurfaceState.Ready && total > 0,
    isGroupedClientSide: false,
    isPagingPlaceholder: false,
  });
}
