import { AgentSessionListCapability } from "@repo/api/src/types/agent-session-list-contract";
import { matchesPriorityFilter } from "@repo/api/src/types/priority-filter";
import { STALE_SESSION_DISPLAY_THRESHOLD_HOURS } from "@repo/api/src/types/session-status";
import type { SessionAttributionResolverCache } from "../src/main/agent-sync/agent-session-attribution.js";
import type {
  AgentSessionUsageAggregate,
  RepositoryScopedSessionIdsOptions,
  SessionCursorRow,
  SessionListCursorFacets,
  SessionListCursorPageRequest,
} from "../src/main/agent-sync/agent-session-read-model.js";
import type { SyncedAgentSession } from "../src/main/agent-sync/agent-session-sync-contract.js";
import type {
  AgentSessionSyncSource,
  SyncedSessionLoadOptions,
} from "../src/main/agent-sync/agent-session-sync-source.js";
import { matchesStatusFilter as matchesSharedStatusFilter } from "../src/main/session/session-status-filter-match.js";
import { DEFAULT_LIST_LIMIT } from "../src/main/session/shared-agent-sessions-list-bounds.js";
import type { BillingMode } from "../src/shared/billing-mode.js";
import type { SharedAgentSessionListResponse } from "../src/shared/shared-agent-sessions-contract.js";

export type SourceCall = {
  kind:
    | "listAllSessionCursorRows"
    | "listRepositoryScopedSessionIds"
    | "listSessionCursorPage"
    | "loadSyncedSessions"
    | "loadPendingOutboxIds"
    | "aggregateUsage"
    | "aggregateAnalytics"
    | "countSessions";
  ids?: string[];
  repositories?: string[];
  repositoryScope?: RepositoryScopedSessionIdsOptions;
  cache?: SessionAttributionResolverCache;
  loadOptions?: SyncedSessionLoadOptions;
  cursorPageRequest?: SessionListCursorPageRequest;
  aggregateFilters?: unknown;
  countFilters?: unknown;
  sourceKey?: string;
};

export function createFakeSource(
  options: {
    cursorRows?: SessionCursorRow[];
    sessions?: Record<string, SyncedAgentSession>;
    loadOrder?: string[];
    rejectListAll?: Error;
    rejectLoad?: Error;
    aggregateUsage?: AgentSessionSyncSource["aggregateUsage"];
    aggregateAnalytics?: AgentSessionSyncSource["aggregateAnalytics"];
    countSessions?: (filters: unknown) => number;
    pendingOutboxIds?: string[];
    rejectLoadPendingOutboxIds?: Error;
  } = {}
): AgentSessionSyncSource & { calls: SourceCall[] } {
  const sessions = options.sessions ?? defaultSessions();
  const calls: SourceCall[] = [];
  const aggregateUsage = options.aggregateUsage;
  const aggregateAnalytics = options.aggregateAnalytics;

  return {
    calls,
    ...(options.pendingOutboxIds || options.rejectLoadPendingOutboxIds
      ? {
          loadPendingOutboxIds(sourceKey: string) {
            calls.push({ kind: "loadPendingOutboxIds", sourceKey });
            if (options.rejectLoadPendingOutboxIds) {
              throw options.rejectLoadPendingOutboxIds;
            }
            return options.pendingOutboxIds ?? [];
          },
        }
      : {}),
    ...(options.countSessions
      ? {
          countSessions(filters: unknown) {
            calls.push({ kind: "countSessions", countFilters: filters });
            return options.countSessions?.(filters) ?? 0;
          },
        }
      : {}),
    listAllSessionCursorRows() {
      if (options.rejectListAll) {
        throw options.rejectListAll;
      }
      calls.push({ kind: "listAllSessionCursorRows" });
      return (
        options.cursorRows ?? Object.keys(sessions).map((id) => cursor(id))
      );
    },
    listRepositoryScopedSessionIds(repositories, cache, scope) {
      calls.push({
        kind: "listRepositoryScopedSessionIds",
        repositories: [...repositories],
        cache,
        ...(scope ? { repositoryScope: { ...scope } } : {}),
      });
      const selected = new Set(repositories);
      const rows =
        options.cursorRows ?? Object.keys(sessions).map((id) => cursor(id));
      const windowed = filterCursorRowsForPageRequest(rows, sessions, {
        ...(scope?.startDate ? { startDate: scope.startDate } : {}),
        ...(scope?.endDate ? { endDate: scope.endDate } : {}),
      });
      const ordered =
        scope?.sortDir === "asc"
          ? [...windowed].sort(
              (a, b) =>
                sessionDateMs(a.updated_at) - sessionDateMs(b.updated_at)
            )
          : windowed;
      return ordered.flatMap((row) => {
        const loaded = sessions[row.id];
        const repositoryFullName =
          loaded?.attribution?.repositoryFullName ?? null;
        return repositoryFullName !== null && selected.has(repositoryFullName)
          ? [row.id]
          : [];
      });
    },
    listSessionCursorPage(request) {
      calls.push({
        kind: "listSessionCursorPage",
        cursorPageRequest: { ...request },
      });
      const rows =
        options.cursorRows ?? Object.keys(sessions).map((id) => cursor(id));
      const filteredRows = filterCursorRowsForPageRequest(
        rows,
        sessions,
        request
      );
      return {
        rows: filteredRows.slice(
          request.offset,
          request.offset + request.limit
        ),
        total: filteredRows.length,
      };
    },
    listUpdatedSessionCursorRows() {
      return [];
    },
    loadSyncedSessions(ids, cache, loadOptions) {
      if (options.rejectLoad) {
        throw options.rejectLoad;
      }
      calls.push({
        kind: "loadSyncedSessions",
        ids: [...ids],
        cache,
        ...(loadOptions ? { loadOptions: { ...loadOptions } } : {}),
      });
      const loadIds = options.loadOrder ?? ids;
      return loadIds.flatMap((id) => {
        const loaded = sessions[id];
        return loaded ? [loaded] : [];
      });
    },
    aggregateUsage: aggregateUsage
      ? (filters) => {
          calls.push({ kind: "aggregateUsage", aggregateFilters: filters });
          return aggregateUsage(filters);
        }
      : undefined,
    aggregateAnalytics: aggregateAnalytics
      ? (filters, cache) => {
          calls.push({ kind: "aggregateAnalytics", aggregateFilters: filters });
          return aggregateAnalytics(filters, cache);
        }
      : undefined,
  };
}

function filterCursorRowsForPageRequest(
  rows: SessionCursorRow[],
  sessions: Record<string, SyncedAgentSession>,
  request: Pick<
    SessionListCursorPageRequest,
    | "startDate"
    | "endDate"
    | "search"
    | "statuses"
    | "userIds"
    | "harness"
    | "harnesses"
    | "models"
    | "priorities"
  >
): SessionCursorRow[] {
  return rows.filter((row) => {
    const loaded = sessions[row.id];
    if (!loaded) {
      return !(
        request.startDate ||
        request.endDate ||
        request.search ||
        (request.statuses && request.statuses.length > 0) ||
        hasFakeCursorFacet(request)
      );
    }
    const activityAt = sessionDateMs(row.updated_at);
    if (request.startDate && activityAt < request.startDate.getTime()) {
      return false;
    }
    if (request.endDate && activityAt > request.endDate.getTime()) {
      return false;
    }
    if (request.search && !fakeMatchesCursorSearch(loaded, request.search)) {
      return false;
    }
    if (
      request.statuses &&
      request.statuses.length > 0 &&
      !request.statuses.some((status) =>
        matchesSharedStatusFilter(loaded, status)
      )
    ) {
      return false;
    }
    return matchesFakeCursorFacets(loaded, request);
  });
}

function hasFakeCursorFacet(request: SessionListCursorFacets): boolean {
  return Boolean(
    request.userIds?.length ||
      request.harness ||
      request.harnesses?.length ||
      request.models?.length ||
      request.priorities?.length
  );
}

function matchesFakeCursorFacets(
  session: SyncedAgentSession,
  request: SessionListCursorFacets
): boolean {
  if (
    request.userIds?.length &&
    !request.userIds.includes(session.userId ?? "")
  ) {
    return false;
  }
  if (request.harness && session.harness !== request.harness) {
    return false;
  }
  if (
    request.harnesses?.length &&
    !request.harnesses.includes(session.harness ?? "unknown")
  ) {
    return false;
  }
  if (
    request.models?.length &&
    !request.models.includes(session.model ?? "unknown")
  ) {
    return false;
  }
  return matchesPriorityFilter(session.priority, request.priorities);
}

function fakeMatchesCursorSearch(
  session: SyncedAgentSession,
  search: string
): boolean {
  const needle = search.toLowerCase();
  const fields = [
    session.name,
    session.externalSessionId,
    session.harness,
    session.cwd,
    session.branch,
    session.attribution?.repositoryFullName,
  ];
  return fields.some((value) => value?.toLowerCase().includes(needle));
}

function sessionDateMs(value: string): number {
  const ms = new Date(value).getTime();
  return Number.isNaN(ms) ? 0 : ms;
}

export function defaultSessions(): Record<string, SyncedAgentSession> {
  return {
    "session-a": session({
      id: "session-a",
      harness: "claude",
      billingMode: "api",
      repositoryFullName: "closedloop-ai/closedloop-ai",
      status: "completed",
    }),
    "session-b": session({
      id: "session-b",
      harness: "codex",
      billingMode: "subscription_unknown",
      worktreePath: "worktree-b",
      status: "running",
    }),
    "session-c": session({
      id: "session-c",
      harness: "opencode",
      billingMode: "unknown",
      cwd: "/tmp/session-c",
      status: "completed",
    }),
  };
}

export type SessionFixtureOptions = {
  id: string;
  status?: string;
  harness?: string;
  billingMode?: BillingMode;
  repositoryFullName?: string | null;
  worktreePath?: string | null;
  cwd?: string | null;
  startedAt?: string;
  updatedAt?: string;
  lastActivityAt?: string;
  awaitingInputSince?: string | null;
  endedAt?: string | null;
  endsWithError?: boolean | null;
  branch?: string | null;
  attribution?: SyncedAgentSession["attribution"];
  metadata?: SyncedAgentSession["metadata"];
  events?: SyncedAgentSession["events"];
  userId?: string | null;
  throttleSources?: SyncedAgentSession["throttleSources"];
  activitySegmentRows?: SyncedAgentSession["activitySegmentRows"];
  tokenEvents?: SyncedAgentSession["tokenEvents"];
};

export function recentActivityAt(): string {
  return new Date(Date.now() - 60_000).toISOString();
}

export function staleActivityAt(): string {
  return new Date(
    Date.now() - (STALE_SESSION_DISPLAY_THRESHOLD_HOURS + 1) * 60 * 60 * 1000
  ).toISOString();
}

export function parityCaseActivityAt(parityCase: {
  readonly staleAnchor: boolean;
}): string {
  return parityCase.staleAnchor ? staleActivityAt() : recentActivityAt();
}

export function parityCaseEndedAt(parityCase: {
  readonly ended: boolean;
}): string | null {
  return parityCase.ended ? PARITY_ENDED_AT : null;
}

const PARITY_ENDED_AT = "2026-01-01T02:00:00.000Z";

export function session(options: SessionFixtureOptions): SyncedAgentSession {
  return {
    externalSessionId: options.id,
    name: `Session ${options.id}`,
    status: options.status ?? "completed",
    harness: options.harness ?? "claude",
    billingMode: options.billingMode ?? "api",
    cwd: options.cwd ?? `/tmp/${options.id}`,
    model: "gpt-test",
    startedAt: options.startedAt ?? "2026-01-01T00:00:00.000Z",
    updatedAt: options.updatedAt ?? "2026-01-01T01:00:00.000Z",
    endedAt:
      "endedAt" in options ? options.endedAt : "2026-01-01T02:00:00.000Z",
    awaitingInputSince:
      "awaitingInputSince" in options
        ? options.awaitingInputSince
        : "2026-01-01T01:30:00.000Z",
    metadata: options.metadata ?? { kind: "fixture" },
    ...sessionOptionalFields(options),
    attribution: options.attribution ?? {
      repositoryFullName: options.repositoryFullName ?? null,
      worktreePath: options.worktreePath ?? null,
      sourceArtifactId: null,
      sourceLoopId: null,
      baseBranch: null,
    },
    agents: sessionAgents(options.id),
    events: options.events ?? sessionEvents(options.id),
    tokenUsageByModel: [
      {
        model: "gpt-test",
        inputTokens: 10,
        outputTokens: 20,
        cacheReadTokens: 3,
        cacheWriteTokens: 4,
        estimatedCostUsd:
          options.billingMode === "subscription_unknown" ? 0.5 : 0.25,
      },
    ],
  };
}

function sessionOptionalFields(
  options: SessionFixtureOptions
): Partial<SyncedAgentSession> {
  return {
    ...(options.branch ? { branch: options.branch } : {}),
    ...(options.lastActivityAt
      ? { lastActivityAt: options.lastActivityAt }
      : {}),
    ...(options.userId ? { userId: options.userId } : {}),
    ...(options.throttleSources
      ? { throttleSources: options.throttleSources }
      : {}),
    ...(options.activitySegmentRows
      ? { activitySegmentRows: options.activitySegmentRows }
      : {}),
    ...(options.tokenEvents ? { tokenEvents: options.tokenEvents } : {}),
    ...("endsWithError" in options
      ? { endsWithError: options.endsWithError }
      : {}),
  };
}

function sessionAgents(id: string): SyncedAgentSession["agents"] {
  return [
    {
      externalAgentId: `${id}-main`,
      name: "Main",
      type: "main",
      status: "completed",
      task: "private task",
      startedAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T01:00:00.000Z",
      endedAt: "2026-01-01T02:00:00.000Z",
    },
    {
      externalAgentId: `${id}-reviewer`,
      name: "Reviewer",
      type: "subagent",
      subagentType: "reviewer",
      status: "failed",
      startedAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T01:00:00.000Z",
      endedAt: "2026-01-01T01:30:00.000Z",
    },
  ];
}

function sessionEvents(id: string): SyncedAgentSession["events"] {
  return [
    {
      externalEventId: `${id}-tool`,
      eventType: "tool_use",
      toolName: "Bash",
      summary: null,
      data: {
        filePath: "src/visible.ts",
        command: "cat secret.txt",
        stdout: "secret",
        stderr: "secret",
        nested: { visible: "yes", content: "secret" },
      },
      createdAt: "2026-01-01T00:05:00.000Z",
    },
    {
      externalEventId: `${id}-error`,
      agentExternalId: `${id}-reviewer`,
      eventType: "agent_error",
      createdAt: "2026-01-01T00:06:00.000Z",
    },
  ];
}

export function cursor(id: string, updatedAt = "2026-01-01T00:00:00.000Z") {
  return { id, updated_at: updatedAt };
}

export function emptyLocalSessionsPage(
  limit: number = DEFAULT_LIST_LIMIT
): SharedAgentSessionListResponse {
  return {
    items: [],
    total: 0,
    idleCount: 0,
    viewerScope: "self",
    pageInfo: {
      capability: AgentSessionListCapability.ServerPaginationV1,
      limit,
      offset: 0,
    },
  };
}

export function usageAggregate(
  overrides: Partial<AgentSessionUsageAggregate> = {}
): AgentSessionUsageAggregate {
  return {
    totalSessions: 0,
    earliestSessionAt: null,
    latestSessionAt: null,
    tokenGroups: [],
    harnessSessionCounts: [],
    userSessionCounts: [],
    repoSessionCounts: [],
    ...overrides,
  };
}
