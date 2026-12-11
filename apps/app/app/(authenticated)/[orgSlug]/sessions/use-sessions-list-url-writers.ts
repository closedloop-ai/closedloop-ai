"use client";

import {
  type SessionsListParamsReplacer,
  useSessionsListUrlWriters as useSharedSessionsListUrlWriters,
} from "@repo/app/agents/hooks/use-sessions-list-url-writers";
import {
  DEFAULT_SESSION_FACET_FILTERS,
  type SessionFacetFilters,
} from "@repo/app/agents/lib/session-filter-adapter";
import {
  type DateRange,
  DEFAULT_DATE_RANGE,
} from "@repo/app/shared/lib/format-utils";
import { useCallback } from "react";
import { restoreGatedProjectFacet } from "./sessions-page-scope";

export function useSessionsListUrlWriters({
  facetFilters,
  markPageReset,
  projectFacetEnabled,
  replaceListParams,
  selectedUserParam,
  setDateRange,
  setFacetFilters,
}: {
  facetFilters: SessionFacetFilters;
  markPageReset: () => void;
  projectFacetEnabled: boolean;
  replaceListParams: SessionsListParamsReplacer;
  selectedUserParam: string;
  setDateRange: (next: DateRange) => void;
  setFacetFilters: (
    next: SessionFacetFilters,
    clearedParamKeys?: readonly string[]
  ) => boolean;
}) {
  const {
    handleDateRangeChange,
    handleFiltersChange,
    handleScopeChange: writeScopeChange,
  } = useSharedSessionsListUrlWriters({
    markPageReset,
    replaceListParams,
    setDateRange,
    setFacetFilters,
  });

  const handleScopeChange = useCallback(
    ({
      clearScopeUser,
      dateRange: nextDateRange,
      facets,
    }: {
      clearScopeUser: boolean;
      dateRange: DateRange | null;
      facets: SessionFacetFilters;
    }) => {
      writeScopeChange({
        clearParamKeys: clearScopeUser ? [selectedUserParam] : [],
        clearWindow: false,
        dateRange: nextDateRange,
        facets: restoreGatedProjectFacet(
          facets,
          facetFilters,
          projectFacetEnabled
        ),
      });
    },
    [facetFilters, projectFacetEnabled, selectedUserParam, writeScopeChange]
  );

  const handleClearFilters = useCallback(() => {
    writeScopeChange({
      clearParamKeys: [selectedUserParam],
      clearWindow: true,
      dateRange: DEFAULT_DATE_RANGE,
      facets: DEFAULT_SESSION_FACET_FILTERS,
    });
  }, [selectedUserParam, writeScopeChange]);

  const handleRemoveSelectedUser = useCallback(
    (nextFilters: SessionFacetFilters) => {
      writeScopeChange({
        clearParamKeys: [selectedUserParam],
        clearWindow: false,
        dateRange: null,
        facets: nextFilters,
      });
    },
    [selectedUserParam, writeScopeChange]
  );

  return {
    handleClearFilters,
    handleDateRangeChange,
    handleFiltersChange,
    handleRemoveSelectedUser,
    handleScopeChange,
  };
}
