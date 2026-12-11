import type { SessionFacetFilters } from "@repo/app/agents/lib/session-filter-adapter";
import {
  isSessionsListReadPending,
  SessionsListReadState,
} from "@repo/app/agents/lib/sessions-list-read-state";

export function buildFacetQuery(facetFilters: SessionFacetFilters) {
  return {
    statuses: facetFilters.statuses,
    userIds: facetFilters.userIds,
    repositories: facetFilters.repositories,
    harnesses: facetFilters.harnesses,
    models: facetFilters.models,
    autonomyTiers: facetFilters.autonomyTiers,
    costBuckets: facetFilters.costBuckets,
    changePresence: facetFilters.changePresence,
    prAssociation: facetFilters.prAssociation,
  };
}

export function getMetricDataRefreshingState({
  canFetchAuxiliaryData,
  hasData,
  isError,
  isFetching,
  isPlaceholderData,
}: {
  canFetchAuxiliaryData: boolean;
  hasData: boolean;
  isError: boolean;
  isFetching: boolean;
  isPlaceholderData: boolean;
}): boolean {
  if (!canFetchAuxiliaryData) {
    return false;
  }
  if (hasData || isError) {
    return false;
  }
  return isFetching || isPlaceholderData;
}

export function resolveDesktopSessionsListReadState({
  isUnavailable,
  readState,
}: {
  isUnavailable: boolean;
  readState: SessionsListReadState;
}): SessionsListReadState {
  if (!isUnavailable) {
    return readState;
  }
  if (isSessionsListReadPending(readState)) {
    return readState;
  }
  return SessionsListReadState.Unavailable;
}
