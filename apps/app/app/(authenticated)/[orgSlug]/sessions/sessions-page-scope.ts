import {
  DEFAULT_SESSION_FACET_FILTERS,
  hasAnyActiveSessionFacet,
  type SessionFacetFilters,
} from "@repo/app/agents/lib/session-filter-adapter";
import {
  type DateRange,
  DEFAULT_DATE_RANGE,
} from "@repo/app/shared/lib/format-utils";

export function resolveSessionsScopeState({
  dateRange,
  effectivePageIndex,
  facetFilters,
  selectedUserId,
}: {
  dateRange: DateRange;
  effectivePageIndex: number;
  facetFilters: SessionFacetFilters;
  selectedUserId: string | null;
}): {
  hasActiveFilters: boolean;
  isListScopeDefault: boolean;
  isUsageScopeDefault: boolean;
} {
  const hasActiveFilters =
    dateRange !== DEFAULT_DATE_RANGE ||
    hasAnyActiveSessionFacet(facetFilters) ||
    Boolean(selectedUserId);
  return {
    hasActiveFilters,
    isListScopeDefault: !hasActiveFilters && effectivePageIndex === 0,
    isUsageScopeDefault: !hasActiveFilters,
  };
}

export function applyProjectFacetGate(
  filters: SessionFacetFilters,
  projectFacetEnabled: boolean
): SessionFacetFilters {
  if (projectFacetEnabled) {
    return filters;
  }
  return {
    ...filters,
    projectIds: DEFAULT_SESSION_FACET_FILTERS.projectIds,
  };
}

export function restoreGatedProjectFacet(
  next: SessionFacetFilters,
  owned: SessionFacetFilters,
  projectFacetEnabled: boolean
): SessionFacetFilters {
  if (projectFacetEnabled || next.projectIds === owned.projectIds) {
    return next;
  }
  return { ...next, projectIds: owned.projectIds };
}
