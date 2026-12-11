"use client";

import { useCallback } from "react";
import type { DateRange } from "../../shared/lib/format-utils";
import { SESSION_URL_OWNED_WINDOW_PARAMS } from "../lib/session-custom-date-window";
import type { SessionFacetFilters } from "../lib/session-filter-adapter";

export type SessionsListParamsReplacer = (
  pageIndex?: number,
  clearParamKeys?: readonly string[],
  writeExtraParams?: (params: URLSearchParams) => void
) => void;

export type SessionsListScopeWrite = {
  clearParamKeys: readonly string[];
  clearWindow: boolean;
  dateRange: DateRange | null;
  facets: SessionFacetFilters;
  search?: { param: string; value: string } | null;
};

export type SessionsListUrlWriters = {
  handleDateRangeChange: (next: DateRange) => void;
  handleFiltersChange: (next: SessionFacetFilters) => void;
  handleScopeChange: (write: SessionsListScopeWrite) => void;
  replacePage: (pageIndex: number) => void;
};

export function useSessionsReplacePage(
  replaceListParams: SessionsListParamsReplacer
): (pageIndex: number) => void {
  return useCallback(
    (pageIndex: number) => replaceListParams(pageIndex),
    [replaceListParams]
  );
}

export function useSessionsListUrlWriters({
  markPageReset,
  replaceListParams,
  setDateRange,
  setFacetFilters,
}: {
  markPageReset?: () => void;
  replaceListParams: SessionsListParamsReplacer;
  setDateRange: (next: DateRange) => void;
  setFacetFilters: (
    next: SessionFacetFilters,
    clearedParamKeys?: readonly string[]
  ) => boolean;
}): SessionsListUrlWriters {
  const replacePage = useSessionsReplacePage(replaceListParams);

  const handleFiltersChange = useCallback(
    (next: SessionFacetFilters) => {
      if (setFacetFilters(next)) {
        markPageReset?.();
        replaceListParams(0);
      }
    },
    [markPageReset, replaceListParams, setFacetFilters]
  );

  const handleDateRangeChange = useCallback(
    (next: DateRange) => {
      markPageReset?.();
      setDateRange(next);
      replaceListParams(0, SESSION_URL_OWNED_WINDOW_PARAMS);
    },
    [markPageReset, replaceListParams, setDateRange]
  );

  const handleScopeChange = useCallback(
    ({
      clearParamKeys,
      clearWindow,
      dateRange: nextDateRange,
      facets,
      search,
    }: SessionsListScopeWrite) => {
      markPageReset?.();
      setFacetFilters(facets, clearParamKeys);
      if (nextDateRange !== null) {
        setDateRange(nextDateRange);
      }
      const setSearch =
        search && search.value !== ""
          ? (params: URLSearchParams) => params.set(search.param, search.value)
          : undefined;
      replaceListParams(
        0,
        [
          ...clearParamKeys,
          ...(search?.value === "" ? [search.param] : []),
          ...(clearWindow || nextDateRange !== null
            ? SESSION_URL_OWNED_WINDOW_PARAMS
            : []),
        ],
        setSearch
      );
    },
    [markPageReset, replaceListParams, setDateRange, setFacetFilters]
  );

  return {
    handleDateRangeChange,
    handleFiltersChange,
    handleScopeChange,
    replacePage,
  };
}
