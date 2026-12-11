import { isSessionVisibleForQuality } from "@repo/api/src/agent-session-filters";
import { SESSIONS_SURFACE_DATE_WINDOW_FIELD } from "../../shared/session-date-window-contract.js";
import type { SharedAgentSessionsListRequest } from "../../shared/shared-agent-sessions-contract.js";
import { createSessionAttributionResolverCache } from "../agent-sync/agent-session-attribution.js";
import {
  type RepositoryScopedSessionIdsOptions,
  SessionListCursorSortKey,
} from "../agent-sync/agent-session-read-model.js";
import type { SyncedAgentSession } from "../agent-sync/agent-session-sync-contract.js";
import type { AgentSessionSyncSource } from "../agent-sync/agent-session-sync-source.js";
import { sessionDateWindowValue } from "../agent-sync/session-date-window.js";
import { sessionHydrationWindows } from "./session-hydration-window.js";
import {
  parseNullableSessionDate,
  parseSessionDate,
} from "./session-instant.js";
import { matchesSessionGroup } from "./session-list-group-key.js";
import {
  matchesLocalFacetFilters,
  matchesLocalSessionSearch,
} from "./session-local-facet-filters.js";
import {
  listFacetsFromQuery,
  selectedStatusesFromQuery,
} from "./session-read-fast-paths.js";
import {
  resolveRepositoryScopedSessionIds,
  sessionMatchesRepositoryFilter,
} from "./session-repository-facet.js";
import { matchesStatusFilter } from "./session-status-filter-match.js";
import { sessionIsSubstantive } from "./session-usage-totals.js";
import { explicitIdsFromRequest } from "./shared-agent-sessions-component-scope.js";
import { LIST_LOAD } from "./shared-agent-sessions-load-shapes.js";
import type { WorkingSetOptions } from "./shared-agent-sessions-options.js";
import {
  type SanitizedQuery,
  sanitizeIds,
} from "./shared-agent-sessions-query.js";
import { indexSessionsById } from "./synced-agent-session-index.js";

export async function streamWorkingSessions(
  source: AgentSessionSyncSource,
  request: SharedAgentSessionsListRequest,
  query: SanitizedQuery,
  options: WorkingSetOptions,
  onMatched: (matched: SyncedAgentSession[]) => void
): Promise<{
  matchedCount: number;
  idleCount: number;
  scannedCount: number;
}> {
  const orderedIds =
    options.narrowBeforeHydration === true
      ? await resolveNarrowedIds(source, request, query)
      : await resolveOrderedIds(source, request, {
          componentSessionIds: query.componentSessionIds,
          repositories: query.repositories,
        });
  let matchedCount = 0;
  let idleCount = 0;
  let scannedCount = 0;
  if (orderedIds.length === 0) {
    return { matchedCount, idleCount, scannedCount };
  }
  for (const windowIds of sessionHydrationWindows(orderedIds)) {
    const cache = createSessionAttributionResolverCache();
    const loaded = await source.loadSyncedSessions(windowIds, cache, LIST_LOAD);
    const loadedById = indexSessionsById(loaded);
    const ordered = windowIds.flatMap((id) => {
      const session = loadedById.get(id);
      return session ? [session] : [];
    });
    scannedCount += ordered.length;
    const partition = partitionWorkingSet(ordered, query, options);
    idleCount += partition.idleCount;
    matchedCount += partition.matched.length;
    onMatched(partition.matched);
  }
  return { matchedCount, idleCount, scannedCount };
}

function partitionWorkingSet(
  ordered: SyncedAgentSession[],
  query: SanitizedQuery,
  options: WorkingSetOptions
): { matched: SyncedAgentSession[]; idleCount: number } {
  const matcher = options.matcher ?? matchesListQuery;
  const bucketIdle =
    options.countIdle === true && query.quality === "substantive";
  const matched: SyncedAgentSession[] = [];
  let idleCount = 0;
  for (const session of ordered) {
    if (!bucketIdle) {
      if (matcher(session, query)) {
        matched.push(session);
      }
      continue;
    }
    if (!matchesQuery(session, query)) {
      continue;
    }
    if (sessionIsSubstantive(session)) {
      matched.push(session);
    } else {
      idleCount += 1;
    }
  }
  return { matched, idleCount };
}

export function matchesListQuery(
  session: SyncedAgentSession,
  query: SanitizedQuery
): boolean {
  if (!matchesQuery(session, query)) {
    return false;
  }
  if (query.quality === "all") {
    return true;
  }
  return isSessionVisibleForQuality(
    sessionIsSubstantive(session),
    query.quality
  );
}

export async function resolveOrderedIds(
  source: AgentSessionSyncSource,
  request: SharedAgentSessionsListRequest,
  options: ResolveOrderedIdsOptions = {}
): Promise<string[]> {
  const explicitIds = explicitIdsFromRequest(request);
  if (options.componentSessionIds !== undefined) {
    return explicitIds === null
      ? [...options.componentSessionIds]
      : explicitIds.filter((id) => options.componentSessionIds?.includes(id));
  }
  if (explicitIds !== null) {
    return explicitIds;
  }
  const orderedIds =
    options.repositories && options.repositories.length > 0
      ? await resolveRepositoryScopedSessionIds(
          source,
          options.repositories,
          createSessionAttributionResolverCache(),
          { ...options.repositoryScope }
        )
      : (await source.listAllSessionCursorRows()).map((row) => row.id);
  return sanitizeIds(orderedIds, { limit: null });
}

type ResolveOrderedIdsOptions = {
  componentSessionIds?: readonly string[];
  repositories?: readonly string[];
  repositoryScope?: RepositoryScopedSessionIdsOptions;
};

function matchesQuery(
  session: SyncedAgentSession,
  query: SanitizedQuery
): boolean {
  if (
    query.componentSessionIds !== undefined &&
    !query.componentSessionIds.includes(session.externalSessionId)
  ) {
    return false;
  }
  if (
    query.harnesses.length === 0 &&
    query.harness &&
    session.harness !== query.harness
  ) {
    return false;
  }
  if (
    query.statuses.length > 0 &&
    !query.statuses.some((status) => matchesStatusFilter(session, status))
  ) {
    return false;
  }
  if (
    query.statuses.length === 0 &&
    query.status &&
    !matchesStatusFilter(session, query.status)
  ) {
    return false;
  }
  if (!sessionMatchesRepositoryFilter(session, query.repositories)) {
    return false;
  }
  if (!matchesLocalFacetFilters(session, query)) {
    return false;
  }
  if (
    query.userIds.length > 0 &&
    !query.userIds.includes(session.userId ?? "")
  ) {
    return false;
  }
  if (
    query.userIds.length === 0 &&
    query.userId &&
    session.userId !== query.userId
  ) {
    return false;
  }
  if (query.search && !matchesLocalSessionSearch(session, query.search)) {
    return false;
  }
  if (query.group && !matchesSessionGroup(session, query.group)) {
    return false;
  }
  return matchesDateBounds(session, query);
}

function matchesDateBounds(
  session: SyncedAgentSession,
  query: SanitizedQuery
): boolean {
  const windowAt = parseSessionDate(
    sessionDateWindowValue(session, query.dateWindowField)
  );
  if (query.startDate && windowAt < query.startDate) {
    return false;
  }
  if (query.endDate && windowAt > query.endDate) {
    return false;
  }
  if (query.completedAfter) {
    const endedAt = parseNullableSessionDate(session.endedAt);
    if (endedAt === null || endedAt < query.completedAfter) {
      return false;
    }
  }
  return true;
}

async function resolveNarrowedIds(
  source: AgentSessionSyncSource,
  request: SharedAgentSessionsListRequest,
  query: SanitizedQuery
): Promise<string[]> {
  const window =
    query.dateWindowField === SESSIONS_SURFACE_DATE_WINDOW_FIELD
      ? {
          ...(query.startDate ? { startDate: query.startDate } : {}),
          ...(query.endDate ? { endDate: query.endDate } : {}),
        }
      : {};
  if (
    !source.listSessionCursorPage ||
    explicitIdsFromRequest(request) !== null ||
    query.componentSessionIds !== undefined ||
    query.repositories.length > 0
  ) {
    return await resolveOrderedIds(source, request, {
      componentSessionIds: query.componentSessionIds,
      repositories: query.repositories,
      repositoryScope: window,
    });
  }
  const statuses = selectedStatusesFromQuery(query);
  const { rows } = await source.listSessionCursorPage({
    limit: Number.MAX_SAFE_INTEGER,
    offset: 0,
    sortBy: SessionListCursorSortKey.Updated,
    sortDir: "desc",
    ...window,
    ...(statuses.length > 0 ? { statuses } : {}),
    ...listFacetsFromQuery(query),
  });
  return sanitizeIds(
    rows.map((row) => row.id),
    { limit: null }
  );
}
