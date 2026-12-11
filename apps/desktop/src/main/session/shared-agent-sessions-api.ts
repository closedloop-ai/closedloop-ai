import { formatCurrency } from "@closedloop-ai/loops-api/currency";
import type { CanonicalAgentSessionListItem } from "@repo/api/src/types/agent-session-list-contract";
import { ListQueryExecution } from "@repo/api/src/types/list-query-observability";
import type { BasicUser } from "@repo/api/src/types/user";
import { locPerDollarFromLines } from "@repo/api/src/utils/loc-per-dollar";
import { SessionPrLifecycleStatus } from "@repo/lib/session-trace/derivation";
import { SESSIONS_SURFACE_DATE_WINDOW_FIELD } from "../../shared/session-date-window-contract.js";
import {
  emptySharedAgentSessionsAnalytics,
  emptySharedAgentSessionsListResponse,
  emptySharedAgentSessionsUsageSummary,
  type SharedAgentSessionAnalytics,
  type SharedAgentSessionListItem,
  type SharedAgentSessionListResponse,
  type SharedAgentSessionsListRequest,
  type SharedAgentSessionsQuery,
  type SharedAgentSessionUsageSummary,
} from "../../shared/shared-agent-sessions-contract.js";
import { createSessionAttributionResolverCache } from "../agent-sync/agent-session-attribution.js";
import type { SyncedAgentSession } from "../agent-sync/agent-session-sync-contract.js";
import type { AgentSessionSyncSource } from "../agent-sync/agent-session-sync-source.js";
import { resolveDesktopMachineName } from "../machine-name.js";
import { foldAnalyticsAggregate } from "./analytics-aggregate-fold.js";
import { localSessionPullRequests } from "./local-session-pull-requests.js";
import { buildLocalSessionIdentity } from "./local-shared-session-identity.js";
import {
  buildLocalCloudSyncDisclosure,
  EMPTY_TRANSCRIPT_VERDICTS,
  loadLocalTranscriptVerdicts,
  type TranscriptVerdictLookup,
} from "./local-transcript-cloud-sync.js";
import { getOrgDirectorySnapshot } from "./org-directory-cache.js";
import {
  DEFAULT_PENDING_OUTBOX_LOOKUP,
  loadPendingOutboxIdSet,
  type PendingOutboxLookup,
  resolveOutboxDisclosureInput,
} from "./pending-outbox-lookup.js";
import { servedSessionActivityAt } from "./session-activity-anchor.js";
import {
  addSessionToAnalyticsFold,
  createAnalyticsFold,
  finishAnalyticsFold,
} from "./session-analytics-fold.js";
import { supportsSessionCompactFilter } from "./session-compact-filter-capability.js";
import {
  createOrderedPageIdWindow,
  sessionHydrationWindows,
} from "./session-hydration-window.js";
import { parseSessionDate } from "./session-instant.js";
import {
  beginSessionListQuery,
  observeSessionListQueryPopulation,
  observeSessionListWorkingSet,
} from "./session-list-query-execution.js";
import {
  type SharedAgentSessionLocCost,
  sessionLocCost,
} from "./session-loc-cost.js";
import {
  canPageBeforeLoading,
  lightweightUsageLoadFitsQuery,
  loadCursorPageBeforeHydration,
  repositoryScopeOptionsFromQuery,
  stillMatchesCursorSelection,
} from "./session-read-fast-paths.js";
import {
  buildLocalSessionTimingAndUsage,
  type SessionTotals,
  sessionToolUseCount,
  sumTokenUsage,
} from "./session-usage-totals.js";
import {
  type SessionSortKeys,
  sessionSortOrder,
} from "./session-working-set-sort.js";
import { readSharedAgentSessionLocCosts } from "./shared-agent-session-loc-cost-read.js";
import { buildLocalSessionPeople } from "./shared-agent-session-people.js";
import { servedSharedSessionStatus } from "./shared-agent-session-status.js";
import {
  buildAggregateFilters,
  buildCountFilters,
  canUseAggregateSessionFilters,
  needsVersionedCompactFilters,
} from "./shared-agent-sessions-aggregate-query.js";
import {
  resolveComponentSessionQuery,
  withComponentScope,
} from "./shared-agent-sessions-component-scope.js";
import { LIST_LOAD } from "./shared-agent-sessions-load-shapes.js";
import type {
  GetSharedAgentSessionsOptions,
  WorkingSetOptions,
} from "./shared-agent-sessions-options.js";
import { sessionListPageEcho } from "./shared-agent-sessions-page-echo.js";
import {
  coerceNonEmptyString,
  type SanitizedQuery,
  sanitizeQuery,
} from "./shared-agent-sessions-query.js";
import {
  addSessionToUsageSummaryFold,
  buildUsageSummary,
  createUsageSummaryFold,
  finishUsageSummaryFold,
  foldUsageAggregate,
} from "./shared-agent-sessions-usage-summary.js";
import {
  matchesListQuery,
  resolveOrderedIds,
  streamWorkingSessions,
} from "./shared-agent-sessions-working-set.js";
import { indexSessionsById } from "./synced-agent-session-index.js";

export type { GetSharedAgentSessionsOptions } from "./shared-agent-sessions-options.js";

const LOCAL_COMPUTE_TARGET_ID = "local-desktop";
const LOCAL_DESKTOP_NAME = "Local Desktop";
const DEFAULT_TRANSCRIPT_LOOKUP: TranscriptVerdictLookup = {
  available: true,
  byId: EMPTY_TRANSCRIPT_VERDICTS,
};

export async function getSharedAgentSessions(
  source: AgentSessionSyncSource | null | undefined,
  request: SharedAgentSessionsListRequest = {},
  options: GetSharedAgentSessionsOptions = {}
): Promise<SharedAgentSessionListResponse> {
  if (!source) {
    return emptySharedAgentSessionsListResponse();
  }

  const query = await resolveComponentSessionQuery(
    source,
    sanitizeQuery(request, SESSIONS_SURFACE_DATE_WINDOW_FIELD)
  );
  const execution = await beginSessionListQuery(
    options,
    source,
    request,
    query
  );
  if (execution === ListQueryExecution.Unsupported) {
    return withComponentScope(emptySharedAgentSessionsListResponse(), query);
  }

  if (
    execution === ListQueryExecution.Count &&
    source.countSessions &&
    (query.quality === "all" ||
      (await supportsSessionCompactFilter(source, "count")))
  ) {
    const total = await source.countSessions(buildCountFilters(query));
    observeSessionListQueryPopulation(options, total);
    return {
      ...(query.componentSlug ? { componentScope: query.componentSlug } : {}),
      items: [],
      total,
      idleCount: 0,
      viewerScope: "self",
      pageInfo: sessionListPageEcho(query),
    };
  }

  const workingSet = await loadWorkingSessions(source, request, query, {
    computeTargetId: options.computeTargetId,
    matcher: matchesListQuery,
    countIdle: true,
    narrowBeforeHydration: query.group !== null,
  });
  observeSessionListWorkingSet(options, workingSet);

  const pendingOutboxLookup = await loadPendingOutboxIdSet(
    source,
    options.computeTargetId ?? null,
    options.readSessionDeadLetterState
  );
  options.onPendingOutboxAvailability?.(pendingOutboxLookup.available);
  const transcriptLookup = await loadLocalTranscriptVerdicts(
    options.computeTargetId ?? null,
    options.loadTranscriptBlobStates,
    workingSet.page.map((session) => session.externalSessionId)
  );
  const orgDirectory = options.orgDirectory ?? getOrgDirectorySnapshot();

  return {
    ...(query.componentSlug ? { componentScope: query.componentSlug } : {}),
    items: workingSet.page.map((session) =>
      mapListItem(session, pendingOutboxLookup, transcriptLookup, orgDirectory)
    ),
    total: workingSet.total,
    idleCount: workingSet.idleCount,
    viewerScope: "self",
    pageInfo: sessionListPageEcho(query),
  };
}

export async function getSharedAgentSessionsByIds(
  source: AgentSessionSyncSource | null | undefined,
  ids: readonly string[]
): Promise<SharedAgentSessionListItem[]> {
  if (!source || ids.length === 0) {
    return [];
  }
  const orderedIds = ids
    .map((id) => coerceNonEmptyString(id))
    .filter((id): id is string => id !== null);
  if (orderedIds.length === 0) {
    return [];
  }
  const cache = createSessionAttributionResolverCache();
  const loaded = await source.loadSyncedSessions(orderedIds, cache);
  const loadedById = indexSessionsById(loaded);
  return orderedIds.flatMap((id) => {
    const session = loadedById.get(id);
    return session ? [mapListItem(session)] : [];
  });
}

export function getSharedAgentSessionLocCostByIds(
  source: AgentSessionSyncSource | null | undefined,
  ids: readonly string[]
): Promise<Map<string, SharedAgentSessionLocCost>> {
  return readSharedAgentSessionLocCosts(source, ids);
}

export type SharedAgentSessionsWithLocCost = {
  items: SharedAgentSessionListItem[];
  locCost: Map<string, SharedAgentSessionLocCost>;
};

export async function getSharedAgentSessionsWithLocCostByIds(
  source: AgentSessionSyncSource | null | undefined,
  ids: readonly string[]
): Promise<SharedAgentSessionsWithLocCost> {
  const locCost = new Map<string, SharedAgentSessionLocCost>();
  if (!source || ids.length === 0) {
    return { items: [], locCost };
  }
  const orderedIds = ids
    .map((id) => coerceNonEmptyString(id))
    .filter((id): id is string => id !== null);
  if (orderedIds.length === 0) {
    return { items: [], locCost };
  }
  const cache = createSessionAttributionResolverCache();
  const loaded = await source.loadSyncedSessions(orderedIds, cache, {
    omitEventData: true,
  });
  const loadedById = indexSessionsById(loaded);
  for (const session of loaded) {
    locCost.set(
      session.externalSessionId,
      sessionLocCost(session, sumTokenUsage(session))
    );
  }
  const items = orderedIds.flatMap((id) => {
    const session = loadedById.get(id);
    return session ? [mapListItem(session)] : [];
  });
  return { items, locCost };
}

export async function getSharedAgentSessionUsage(
  source: AgentSessionSyncSource | null | undefined,
  request: SharedAgentSessionsQuery = {}
): Promise<SharedAgentSessionUsageSummary> {
  if (!source) {
    return emptySharedAgentSessionsUsageSummary();
  }

  const query = await resolveComponentSessionQuery(
    source,
    sanitizeQuery(request, SESSIONS_SURFACE_DATE_WINDOW_FIELD)
  );
  if (query.hasUnsupportedCloudFilter || query.scopeUnsatisfiable) {
    return emptySharedAgentSessionsUsageSummary();
  }

  if (
    source.aggregateUsage &&
    canUseAggregateSessionFilters(request, query) &&
    (!needsVersionedCompactFilters(query) ||
      (await supportsSessionCompactFilter(source, "usage")))
  ) {
    const aggregate = await source.aggregateUsage(buildAggregateFilters(query));
    return withComponentScope(foldUsageAggregate(aggregate), query);
  }

  if (source.loadUsageSessions && lightweightUsageLoadFitsQuery(query)) {
    const orderedIds = await resolveOrderedIds(source, request, {
      componentSessionIds: query.componentSessionIds,
      repositories: query.repositories,
    });
    if (orderedIds.length === 0) {
      return withComponentScope(buildUsageSummary([]), query);
    }
    const fold = createUsageSummaryFold();
    for (const windowIds of sessionHydrationWindows(orderedIds)) {
      const loaded = await source.loadUsageSessions(windowIds);
      const loadedById = indexSessionsById(loaded);
      for (const id of windowIds) {
        const session = loadedById.get(id);
        if (session && matchesListQuery(session, query)) {
          addSessionToUsageSummaryFold(fold, session);
        }
      }
    }
    return withComponentScope(finishUsageSummaryFold(fold), query);
  }

  const fold = createUsageSummaryFold();
  await streamWorkingSessions(
    source,
    request,
    query,
    { matcher: matchesListQuery, narrowBeforeHydration: query.group !== null },
    (matched) => {
      for (const session of matched) {
        addSessionToUsageSummaryFold(fold, session);
      }
    }
  );
  return withComponentScope(finishUsageSummaryFold(fold), query);
}

export async function getSharedAgentSessionAnalytics(
  source: AgentSessionSyncSource | null | undefined,
  request: SharedAgentSessionsListRequest = {}
): Promise<SharedAgentSessionAnalytics> {
  if (!source) {
    return emptySharedAgentSessionsAnalytics();
  }

  const query = await resolveComponentSessionQuery(
    source,
    sanitizeQuery(request, SESSIONS_SURFACE_DATE_WINDOW_FIELD)
  );
  if (query.hasUnsupportedCloudFilter || query.scopeUnsatisfiable) {
    return emptySharedAgentSessionsAnalytics();
  }

  if (
    source.aggregateAnalytics &&
    canUseAggregateSessionFilters(request, query) &&
    (!needsVersionedCompactFilters(query) ||
      (await supportsSessionCompactFilter(source, "analytics")))
  ) {
    const cache = createSessionAttributionResolverCache();
    const aggregate = await source.aggregateAnalytics(
      buildAggregateFilters(query),
      cache
    );
    return foldAnalyticsAggregate(aggregate);
  }

  const fold = createAnalyticsFold();
  await streamWorkingSessions(
    source,
    request,
    query,
    { matcher: matchesListQuery, narrowBeforeHydration: query.group !== null },
    (matched) => {
      for (const session of matched) {
        addSessionToAnalyticsFold(fold, session);
      }
    }
  );
  return finishAnalyticsFold(fold);
}

async function loadWorkingSessions(
  source: AgentSessionSyncSource,
  request: SharedAgentSessionsListRequest,
  query: SanitizedQuery,
  options: WorkingSetOptions
): Promise<{
  page: SyncedAgentSession[];
  total: number;
  idleCount: number;
  scannedCount?: number;
}> {
  const cursorPage = await loadCursorPageBeforeHydration(
    source,
    request,
    query
  );
  if (cursorPage) {
    const hydrated = await loadOrderedPage(
      source,
      cursorPage.rows.map((row) => row.id)
    );
    const page = hydrated.filter((session) =>
      stillMatchesCursorSelection(session, query)
    );
    return {
      page,
      total: cursorPage.total,
      idleCount: cursorPage.idleCount ?? 0,
    };
  }

  if (canPageBeforeLoading(source, request, query)) {
    const orderedIds = await resolveOrderedIds(source, request, {
      componentSessionIds: query.componentSessionIds,
      repositories: query.repositories,
      repositoryScope: repositoryScopeOptionsFromQuery(query),
    });
    if (orderedIds.length === 0) {
      return { page: [], total: 0, idleCount: 0 };
    }
    const pageIds = orderedIds.slice(query.offset, query.offset + query.limit);
    const page = await loadOrderedPage(source, pageIds);
    return {
      page,
      total: orderedIds.length,
      idleCount: 0,
    };
  }
  const order = sessionSortOrder(query);
  const pageWindow = createOrderedPageIdWindow<SessionSortKeys | null>(
    query.offset + query.limit,
    order?.compare ?? null
  );
  const { matchedCount, idleCount, scannedCount } = await streamWorkingSessions(
    source,
    request,
    query,
    options,
    (matched) =>
      pageWindow.merge(
        matched.map((session) => ({
          id: session.externalSessionId,
          key: order?.keyFor(session, options.computeTargetId ?? null) ?? null,
        }))
      )
  );
  const pageIds = pageWindow.pageIds(query.offset, query.limit);
  if (pageIds.length === 0) {
    return {
      page: [],
      total: matchedCount,
      idleCount,
      scannedCount,
    };
  }
  const matcher = options.matcher ?? matchesListQuery;
  const hydrated = await loadOrderedPage(source, pageIds);
  return {
    page: hydrated.filter((session) => matcher(session, query)),
    total: matchedCount,
    idleCount,
    scannedCount,
  };
}

async function loadOrderedPage(
  source: AgentSessionSyncSource,
  pageIds: string[]
): Promise<SyncedAgentSession[]> {
  const cache = createSessionAttributionResolverCache();
  const loaded = await source.loadSyncedSessions(pageIds, cache, LIST_LOAD);
  const loadedById = indexSessionsById(loaded);
  return pageIds.flatMap((id) => {
    const session = loadedById.get(id);
    return session ? [session] : [];
  });
}

export function mapListItem(
  session: SyncedAgentSession,
  pendingOutbox: PendingOutboxLookup = DEFAULT_PENDING_OUTBOX_LOOKUP,
  transcripts: TranscriptVerdictLookup = DEFAULT_TRANSCRIPT_LOOKUP,
  orgDirectory: ReadonlyMap<string, BasicUser> = getOrgDirectorySnapshot()
): CanonicalAgentSessionListItem {
  const totals = sumTokenUsage(session);
  const attribution = session.attribution ?? null;
  const updatedAt = parseSessionDate(session.updatedAt);
  const status = servedSharedSessionStatus(session);
  const prs = localSessionPullRequests(session);
  const primaryModel = session.model ?? null;
  const toolUseCount = sessionToolUseCount(session);

  return {
    ...buildLocalSessionIdentity(
      session,
      attribution,
      status,
      primaryModel,
      prs
    ),
    ...buildLocalSessionTraceFields(session, totals, prs, toolUseCount),
    ...buildLocalSessionPeople(session.userId, orgDirectory),
    ...buildLocalSessionTimingAndUsage(
      session,
      totals,
      updatedAt,
      toolUseCount
    ),
    ...buildLocalSessionRelations(updatedAt),
    lastActivityAt: servedSessionActivityAt(session),
    ...buildLocalCloudSyncDisclosure(
      resolveOutboxDisclosureInput(pendingOutbox, session.externalSessionId),
      transcripts.available
        ? {
            available: true,
            verdict: transcripts.byId.get(session.externalSessionId),
          }
        : { available: false }
    ),
  };
}

function buildLocalSessionTraceFields(
  session: SyncedAgentSession,
  totals: SessionTotals,
  prs: NonNullable<SyncedAgentSession["prs"]>,
  toolUseCount: number
): Pick<
  SharedAgentSessionListItem,
  | "activeAgent"
  | "activityBuckets"
  | "autonomy"
  | "cache"
  | "cacheWrite"
  | "cost"
  | "filesChanged"
  | "gitDiffStats"
  | "branchDiffStats"
  | "kloc"
  | "locPerDollar"
  | "linesAdded"
  | "linesRemoved"
  | "markers"
  | "phaseIterations"
  | "phaseLoopbacks"
  | "phases"
  | "prsMerged"
  | "span"
  | "steeringEpisodes"
  | "throttles"
  | "tokensIn"
  | "tokensOut"
  | "toolCallsTotal"
  | "turns"
  | "waitingUser"
  | "wallClock"
> {
  return {
    prsMerged: countMergedPullRequests(prs),
    cost: formatCurrency(totals.estimatedCost),
    wallClock: session.wallClock ?? null,
    activeAgent: session.activeAgent ?? null,
    waitingUser: session.waitingUser ?? null,
    linesAdded: session.linesAdded ?? null,
    linesRemoved: session.linesRemoved ?? null,
    filesChanged: session.filesChanged ?? null,
    kloc: null,
    locPerDollar: locPerDollarFromLines(null, totals.estimatedCost),
    gitDiffStats: session.gitDiffStats ?? null,
    branchDiffStats: session.branchDiffStats ?? null,
    turns: session.turns ?? null,
    toolCallsTotal: toolUseCount,
    steeringEpisodes: session.steeringEpisodes ?? null,
    autonomy: session.autonomy ?? null,
    tokensIn: totals.inputTokens,
    tokensOut: totals.outputTokens,
    cache: totals.cacheReadTokens,
    cacheWrite: totals.cacheWriteTokens,
    activityBuckets: session.activityBuckets ?? [],
    span: session.span ?? null,
    markers: session.markers ?? [],
    throttles: session.throttles ?? [],
    phases: session.phases ?? [],
    phaseIterations: session.phaseIterations ?? {},
    phaseLoopbacks: session.phaseLoopbacks ?? [],
  };
}

function buildLocalSessionRelations(
  updatedAt: Date
): Pick<
  SharedAgentSessionListItem,
  "baseBranch" | "computeTarget" | "sourceArtifactId" | "sourceLoopId"
> {
  return {
    baseBranch: null,
    sourceArtifactId: null,
    sourceLoopId: null,
    computeTarget: {
      id: LOCAL_COMPUTE_TARGET_ID,
      machineName: resolveDesktopMachineName() || LOCAL_DESKTOP_NAME,
      isOnline: true,
      lastSeenAt: updatedAt,
      lastAgentSessionSyncAt: null,
    },
  };
}

function countMergedPullRequests(
  prs: NonNullable<SyncedAgentSession["prs"]>
): number {
  return prs.filter(
    (pr) => pr.status.toLowerCase() === SessionPrLifecycleStatus.Merged
  ).length;
}
