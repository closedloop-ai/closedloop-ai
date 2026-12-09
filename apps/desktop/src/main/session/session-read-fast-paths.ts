import { isExhaustiveCostFilter } from "@repo/api/src/agent-session-filters";
import type { SharedAgentSessionsListRequest } from "../../shared/shared-agent-sessions-contract.js";
import {
  type RepositoryScopedSessionIdsOptions,
  type SessionListCursorFacets,
  type SessionListCursorPageRequest,
  SessionListCursorSortKey,
} from "../agent-sync/agent-session-read-model.js";
import type { SyncedAgentSession } from "../agent-sync/agent-session-sync-contract.js";
import type { AgentSessionSyncSource } from "../agent-sync/agent-session-sync-source.js";
import { supportsSessionCompactFilter } from "./session-compact-filter-capability.js";
import { matchesLocalFacetFilters } from "./session-local-facet-filters.js";
import {
  canPageRepositoryFilterBeforeHydration,
  sessionMatchesRepositoryFilter,
} from "./session-repository-facet.js";
import { matchesStatusFilter } from "./session-status-filter-match.js";
import type { SanitizedQuery } from "./shared-agent-sessions-query.js";

export function hasNoLocalFacetFilters(query: SanitizedQuery): boolean {
  return (
    query.harnesses.length === 0 &&
    query.models.length === 0 &&
    query.autonomyTiers.length === 0 &&
    (query.costBuckets.length === 0 ||
      isExhaustiveCostFilter(query.costBuckets)) &&
    query.changePresence.length === 0 &&
    query.prAssociation.length === 0 &&
    query.priorities.length === 0 &&
    query.group === null
  );
}

export function canUseListCursorPage(
  request: SharedAgentSessionsListRequest,
  query: SanitizedQuery
): boolean {
  return (
    !Object.hasOwn(request, "ids") &&
    query.completedAfter === null &&
    hasNoLocalFacetFilters({
      ...query,
      harnesses: [],
      models: [],
      priorities: [],
    }) &&
    listCursorSortFromQuery(query) !== null
  );
}

export function listCursorSortFromQuery(
  query: SanitizedQuery
): { sortBy: SessionListCursorSortKey; sortDir: "asc" | "desc" } | null {
  if (query.sortRules.length > 1) {
    return null;
  }
  const cursorSort = cursorSortKeyFromQuery(query);
  if (cursorSort) {
    return { sortBy: cursorSort, sortDir: query.sortDir };
  }
  if (query.sortBy === null) {
    return { sortBy: SessionListCursorSortKey.Updated, sortDir: "desc" };
  }
  if (query.sortBy === SessionListCursorSortKey.Updated) {
    return { sortBy: SessionListCursorSortKey.Updated, sortDir: query.sortDir };
  }
  return null;
}

export function canPageBeforeLoading(
  source: AgentSessionSyncSource,
  request: SharedAgentSessionsListRequest,
  query: SanitizedQuery
): boolean {
  return (
    !Object.hasOwn(request, "ids") &&
    query.componentSessionIds === undefined &&
    canPageWindowAndSortBeforeHydration(source, query) &&
    query.completedAfter === null &&
    query.harness === null &&
    query.status === null &&
    query.statuses.length === 0 &&
    query.userId === null &&
    query.userIds.length === 0 &&
    canPageRepositoryFilterBeforeHydration(source, query.repositories) &&
    hasNoLocalFacetFilters(query) &&
    query.quality === "all" &&
    query.search === null
  );
}

export function canPageWindowAndSortBeforeHydration(
  source: AgentSessionSyncSource,
  query: SanitizedQuery
): boolean {
  const windowed = query.startDate !== null || query.endDate !== null;
  const sorted = query.sortBy !== null;
  if (!(windowed || sorted)) {
    return true;
  }
  if (query.sortRules.length > 1) {
    return false;
  }
  if (
    query.repositories.length === 0 ||
    source.listRepositoryScopedSessionIds === undefined
  ) {
    return false;
  }
  return !sorted || cursorSortKeyFromQuery(query) !== null;
}

export function cursorSortKeyFromQuery(
  query: SanitizedQuery
): SessionListCursorSortKey | null {
  if (
    query.sortBy === SessionListCursorSortKey.LastActivity ||
    query.sortBy === SessionListCursorSortKey.Started
  ) {
    return query.sortBy;
  }
  return null;
}

export function repositoryScopeOptionsFromQuery(
  query: SanitizedQuery
): RepositoryScopedSessionIdsOptions {
  const sortBy = cursorSortKeyFromQuery(query);
  return {
    ...(query.startDate ? { startDate: query.startDate } : {}),
    ...(query.endDate ? { endDate: query.endDate } : {}),
    ...(sortBy ? { sortBy, sortDir: query.sortDir } : {}),
  };
}

export function selectedStatusesFromQuery(
  query: SanitizedQuery
): readonly string[] {
  if (query.statuses.length > 0) {
    return query.statuses;
  }
  return query.status ? [query.status] : [];
}

export async function loadCursorPageBeforeHydration(
  source: AgentSessionSyncSource,
  request: SharedAgentSessionsListRequest,
  query: SanitizedQuery
): Promise<SessionListCursorPageResult | null> {
  if (!canLoadCursorPageBeforeHydration(source, request, query)) {
    return null;
  }
  if (
    (query.quality !== "all" || query.repositories.length > 0) &&
    !(await supportsSessionCompactFilter(source, "cursor"))
  ) {
    return null;
  }
  const cursorSort = listCursorSortFromQuery(query);
  if (!(cursorSort && source.listSessionCursorPage)) {
    return null;
  }
  return source.listSessionCursorPage({
    ...listCursorSelectionFromQuery(query),
    limit: query.limit,
    offset: query.offset,
    sortBy: cursorSort.sortBy,
    sortDir: cursorSort.sortDir,
  });
}

export function canLoadCursorPageBeforeHydration(
  source: AgentSessionSyncSource,
  request: SharedAgentSessionsListRequest,
  query: SanitizedQuery
): boolean {
  return Boolean(
    source.listSessionCursorPage &&
      ((query.quality === "all" && query.repositories.length === 0) ||
        source.readSessionCompactFilterCapabilities) &&
      listCursorSortFromQuery(query) &&
      canUseListCursorPage(request, query)
  );
}

function ownerIdsFromQuery(query: SanitizedQuery): { userIds?: string[] } {
  if (query.userIds.length > 0) {
    return { userIds: query.userIds };
  }
  return query.userId ? { userIds: [query.userId] } : {};
}

export function listFacetsFromQuery(
  query: SanitizedQuery
): SessionListCursorFacets {
  return {
    ...(query.componentSessionIds === undefined
      ? {}
      : { componentSessionIds: query.componentSessionIds }),
    ...ownerIdsFromQuery(query),
    ...(query.harnesses.length === 0 && query.harness
      ? { harness: query.harness }
      : {}),
    ...(query.harnesses.length > 0 ? { harnesses: query.harnesses } : {}),
    ...(query.models.length > 0 ? { models: query.models } : {}),
    ...(query.priorities.length > 0 ? { priorities: query.priorities } : {}),
  };
}

type SessionListCursorPageResult = {
  rows: { id: string }[];
  total: number;
  idleCount?: number;
};

export function lightweightUsageLoadFitsQuery(query: SanitizedQuery): boolean {
  return (
    query.quality === "all" &&
    query.search === null &&
    query.autonomyTiers.length === 0 &&
    (query.costBuckets.length === 0 ||
      isExhaustiveCostFilter(query.costBuckets)) &&
    query.changePresence.length === 0 &&
    query.prAssociation.length === 0
  );
}

export function stillMatchesCursorSelection(
  session: SyncedAgentSession,
  query: SanitizedQuery
): boolean {
  const statuses = selectedStatusesFromQuery(query);
  return (
    (statuses.length === 0 ||
      statuses.some((status) => matchesStatusFilter(session, status))) &&
    matchesLocalFacetFilters(session, query) &&
    sessionMatchesRepositoryFilter(session, query.repositories)
  );
}

export function listCursorSelectionFromQuery(
  query: SanitizedQuery
): Omit<
  SessionListCursorPageRequest,
  "limit" | "offset" | "sortBy" | "sortDir"
> {
  const statuses = selectedStatusesFromQuery(query);
  return {
    ...(query.quality === "all" ? {} : { quality: query.quality }),
    ...(query.repositories.length > 0
      ? { repositories: query.repositories }
      : {}),
    ...(query.startDate ? { startDate: query.startDate } : {}),
    ...(query.endDate ? { endDate: query.endDate } : {}),
    ...(query.search ? { search: query.search } : {}),
    ...(statuses.length > 0 ? { statuses } : {}),
    ...listFacetsFromQuery(query),
  };
}
