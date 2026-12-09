import type { SortDirection } from "@closedloop-ai/design-system/components/ui/sortable-column-header";
import {
  type SessionsListParamsReplacer,
  useSessionsListUrlWriters as useSharedSessionsListUrlWriters,
} from "@repo/app/agents/hooks/use-sessions-list-url-writers";
import type { SessionFacetFilters } from "@repo/app/agents/lib/session-filter-adapter";
import type {
  SessionSortDir,
  SessionSortKey,
} from "@repo/app/agents/lib/session-sort-group";
import type { DateRange } from "@repo/app/shared/lib/format-utils";
import { useCallback } from "react";

export type SessionsListUrlWriters = {
  handleDateRangeChange: (next: DateRange) => void;
  handleFiltersChange: (next: SessionFacetFilters) => void;
  handleScopeChange: (delta: {
    dateRange: DateRange | null;
    facets: SessionFacetFilters;
    search: string | null;
  }) => void;
  handleSort: (column: string, direction: SortDirection) => void;
  setPage: (nextPage: number) => void;
};

export function useSessionsListUrlWriters({
  replaceListParams,
  searchParam,
  setDateRange,
  setFacetFilters,
  setSort,
}: {
  replaceListParams: SessionsListParamsReplacer;
  searchParam: string;
  setDateRange: (next: DateRange) => void;
  setFacetFilters: (
    next: SessionFacetFilters,
    clearedParamKeys?: readonly string[]
  ) => boolean;
  setSort: (sortKey: SessionSortKey | null, sortDir: SessionSortDir) => void;
}): SessionsListUrlWriters {
  const {
    handleDateRangeChange,
    handleFiltersChange,
    handleScopeChange: writeScopeChange,
    replacePage: setPage,
  } = useSharedSessionsListUrlWriters({
    replaceListParams,
    setDateRange,
    setFacetFilters,
  });

  const handleSort = useCallback(
    (column: string, direction: SortDirection) => {
      setSort(column as SessionSortKey, direction as SessionSortDir);
      setPage(0);
    },
    [setPage, setSort]
  );

  const handleScopeChange = useCallback(
    ({
      dateRange,
      facets,
      search,
    }: {
      dateRange: DateRange | null;
      facets: SessionFacetFilters;
      search: string | null;
    }) => {
      writeScopeChange({
        clearParamKeys: [],
        clearWindow: false,
        dateRange,
        facets,
        search: search === null ? null : { param: searchParam, value: search },
      });
    },
    [searchParam, writeScopeChange]
  );

  return {
    handleDateRangeChange,
    handleFiltersChange,
    handleScopeChange,
    handleSort,
    setPage,
  };
}
