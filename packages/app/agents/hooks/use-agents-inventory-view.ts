"use client";

import type {
  AgentComponent,
  AgentComponentSortDir,
  AgentComponentSortKey,
} from "@repo/api/src/types/agent-component";
import {
  type AgentComponentPageDataRequest,
  type AgentComponentPageDataResult,
  deserializeSummaryAggregate,
} from "@repo/api/src/utils/agent-component-page-data";
import {
  type AgentComponentFacetCounts,
  type AgentComponentFilters,
  countFacetValues,
  filterAgentComponentRows,
  sortAgentComponentRows,
} from "@repo/api/src/utils/agent-component-reduce";
import {
  computeSummaryAggregatePair,
  type SummaryAggregate,
} from "@repo/api/src/utils/agent-component-summary-aggregate";
import { useSettledValue } from "@repo/design-system/hooks/use-settled-value";
import { useMemo } from "react";
import { useFeatureFlagEnabledOptional } from "../../shared/feature-flags/use-feature-flag-enabled";
import {
  AGENTS_BOUNDED_PAGE_DATA_FEATURE_FLAG_KEY,
  AGENTS_SOURCE_PROVENANCE_FEATURE_FLAG_KEY,
} from "../../shared/lib/feature-flags";
import { gateRestoredRead } from "../../shared/query/gate-restored-read";
import { useAgentComponentsDataSource } from "../data-source/provider";
import { AGENT_INVENTORY_FETCH_LIMIT } from "../lib/agents-timeframe";
import { useCompleteAgentComponents } from "./use-agent-components";
import { useAgentComponentsPageData } from "./use-agent-components-page-data";
import {
  type AgentsInventoryControl,
  useAgentsInventoryFilterState,
} from "./use-agents-inventory-control";

export type AgentsInventoryView = {
  filters: AgentComponentFilters;
  handleFiltersChange: (next: AgentComponentFilters) => void;
  page: number;
  setPage: (page: number) => void;
  totalPages: number;
  total: number;
  pageRows: AgentComponent[];
  facets: AgentComponentFacetCounts;
  facetsSettled: boolean;
  summary: {
    current: SummaryAggregate;
    previous: SummaryAggregate | undefined;
  };
  isLoading: boolean;
  isError: boolean;
};

export type AgentsInventoryViewParams = {
  startDate?: string;
  precedingRange?: { prevStart: string; prevEnd: string };
  supportsDateWindow: boolean;
  sortKey: AgentComponentSortKey;
  sortDir: AgentComponentSortDir;
  pageSize: number;
  control: AgentsInventoryControl;
  honestSourceEnabled: boolean;
  boundedPageDataEnabled: boolean;
  isViewReady: boolean;
};

export function useAgentsInventoryView(
  params: AgentsInventoryViewParams
): AgentsInventoryView {
  const {
    startDate,
    precedingRange,
    sortKey,
    sortDir,
    pageSize,
    control,
    honestSourceEnabled,
    boundedPageDataEnabled,
    supportsDateWindow,
    isViewReady,
  } = params;

  const dataSource = useAgentComponentsDataSource();
  const boundedPageDataActive =
    boundedPageDataEnabled && dataSource.pageData !== undefined;

  const legacyEnabled = !boundedPageDataActive;
  const {
    data,
    isLoading: legacyLoading,
    isError: legacyError,
  } = useCompleteAgentComponents(
    { limit: AGENT_INVENTORY_FETCH_LIMIT, startDate },
    { enabled: legacyEnabled }
  );
  const allRows: AgentComponent[] = data?.items ?? EMPTY_ROWS;

  const facetUniverseEnabled =
    legacyEnabled && supportsDateWindow && startDate !== undefined;
  const facetUniverse = useCompleteAgentComponents(
    { limit: AGENT_INVENTORY_FETCH_LIMIT },
    { enabled: facetUniverseEnabled }
  );
  const facetUniverseRows: AgentComponent[] =
    facetUniverse.data?.items ?? allRows;

  const previousEnabled = legacyEnabled && precedingRange !== undefined;
  const { data: previousData } = useCompleteAgentComponents(
    {
      limit: AGENT_INVENTORY_FETCH_LIMIT,
      startDate: precedingRange?.prevStart,
      endDate: precedingRange?.prevEnd,
    },
    { enabled: previousEnabled }
  );
  const previousRows: AgentComponent[] | undefined = precedingRange
    ? (previousData?.items ?? undefined)
    : undefined;

  const sortedRows = useMemo(
    () => sortAgentComponentRows(allRows, sortKey, sortDir),
    [allRows, sortKey, sortDir]
  );

  const {
    filters,
    filteredRows,
    pagedRows,
    page: legacyPage,
    setPage,
    totalPages: legacyTotalPages,
    handleFiltersChange,
    requestedPage,
  } = useAgentsInventoryFilterState(
    boundedPageDataActive ? EMPTY_ROWS : sortedRows,
    pageSize,
    honestSourceEnabled,
    control
  );

  const settledSearch = useSettledValue(
    filters.search,
    boundedPageDataActive ? AGENT_INVENTORY_SEARCH_SETTLE_MS : 0
  );
  const requestFilters = useMemo(
    () =>
      filters.search === settledSearch
        ? filters
        : { ...filters, search: settledSearch },
    [filters, settledSearch]
  );

  const pageDataRequest = useMemo(
    () => ({
      filters: requestFilters,
      sortBy: sortKey,
      sortDir,
      page: requestedPage,
      pageSize,
      honestSource: honestSourceEnabled,
      dedupePluginRollups: true,
      ...(startDate ? { startDate } : {}),
      ...(precedingRange ?? {}),
      unwindowedFacetUniverse: supportsDateWindow,
    }),
    [
      requestFilters,
      sortKey,
      sortDir,
      requestedPage,
      pageSize,
      honestSourceEnabled,
      startDate,
      precedingRange,
      supportsDateWindow,
    ]
  );

  const {
    data: pageData,
    isLoading: pageDataLoading,
    isError: pageDataError,
  } = useGatedPageData(pageDataRequest, boundedPageDataActive, isViewReady);

  const legacyFacets = useMemo(
    () =>
      countFacetValues(
        filteredRows,
        facetUniverseRows,
        filters,
        harnessCountRowsFor(
          filteredRows,
          sortedRows,
          filters,
          honestSourceEnabled
        ),
        honestSourceEnabled
      ),
    [filteredRows, facetUniverseRows, sortedRows, filters, honestSourceEnabled]
  );

  const legacySummary = useMemo(
    () =>
      computeSummaryAggregatePair(
        filteredRows,
        previousRows === undefined
          ? undefined
          : filterAgentComponentRows(
              previousRows,
              filters,
              honestSourceEnabled
            ),
        true
      ),
    [filteredRows, previousRows, filters, honestSourceEnabled]
  );

  if (!boundedPageDataActive) {
    return {
      filters,
      handleFiltersChange,
      page: legacyPage,
      setPage,
      totalPages: legacyTotalPages,
      total: filteredRows.length,
      pageRows: pagedRows,
      facets: legacyFacets,
      facetsSettled:
        data !== undefined &&
        !legacyError &&
        (!facetUniverseEnabled || facetUniverse.isSuccess),
      summary: legacySummary,
      isLoading: legacyLoading,
      isError: legacyError,
    };
  }

  return {
    filters,
    handleFiltersChange,
    page: pageData?.page ?? requestedPage,
    setPage,
    totalPages: pageData?.totalPages ?? 1,
    total: pageData?.filteredTotal ?? 0,
    pageRows: pageData?.items ?? EMPTY_ROWS,
    facets: pageData?.facets ?? EMPTY_FACETS,
    facetsSettled: pageData !== undefined && !pageDataError,
    summary: {
      current: pageData
        ? deserializeSummaryAggregate(pageData.current)
        : EMPTY_SUMMARY,
      previous: pageData?.previous
        ? deserializeSummaryAggregate(pageData.previous)
        : undefined,
    },
    isLoading: pageDataLoading,
    isError: pageDataError,
  };
}

function harnessCountRowsFor(
  filteredRows: AgentComponent[],
  sortedRows: AgentComponent[],
  filters: AgentComponentFilters,
  honestSourceEnabled: boolean
): AgentComponent[] {
  if (filters.harnesses.length === 0) {
    return filteredRows;
  }
  return filterAgentComponentRows(
    sortedRows,
    { ...filters, harnesses: [] },
    honestSourceEnabled
  );
}

export const AGENT_INVENTORY_SEARCH_SETTLE_MS = 250;

const EMPTY_ROWS: AgentComponent[] = [];
const EMPTY_FACETS: AgentComponentFacetCounts = {
  collaborators: [],
  sources: [],
  harnesses: [],
};

const EMPTY_SUMMARY: SummaryAggregate = {
  components: 0,
  invocations: 0,
  locPerDollar: null,
  locPerDollarSampleSize: 0,
  collaborators: 0,
  hasVerifiableLocPerDollar: false,
  invocationsExact: true,
  invocationsPluginCoverage: new Map(),
};

export type AgentsInventoryGatedViewParams = Omit<
  AgentsInventoryViewParams,
  "boundedPageDataEnabled" | "honestSourceEnabled"
>;

export function useAgentsInventoryViewGated(
  params: AgentsInventoryGatedViewParams
): AgentsInventoryView {
  const honestSourceEnabled = useFeatureFlagEnabledOptional(
    AGENTS_SOURCE_PROVENANCE_FEATURE_FLAG_KEY
  );

  const boundedPageDataEnabled = useFeatureFlagEnabledOptional(
    AGENTS_BOUNDED_PAGE_DATA_FEATURE_FLAG_KEY
  );

  return useAgentsInventoryView({
    ...params,
    boundedPageDataEnabled,
    honestSourceEnabled,
  });
}

function useGatedPageData(
  request: AgentComponentPageDataRequest,
  boundedPageDataActive: boolean,
  isViewReady: boolean
): {
  data: AgentComponentPageDataResult | undefined;
  isLoading: boolean;
  isError: boolean;
} {
  const query = useAgentComponentsPageData(request, {
    enabled: boundedPageDataActive && isViewReady,
  });
  const gated = gateRestoredRead(isViewReady, {
    data: query.data,
    isPending: query.isLoading,
  });
  return {
    data: gated.data,
    isLoading: gated.isPending,
    isError: isViewReady && query.isError,
  };
}
