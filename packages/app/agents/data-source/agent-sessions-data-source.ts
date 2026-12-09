import type { SessionQuality } from "@repo/api/src/agent-session-filters";
import type {
  AgentComponentInvocationSessionTreePage,
  AgentComponentInvocationSessionTreeRequest,
} from "@repo/api/src/types/agent-component-invocation-session-tree";
import type {
  AgentSessionAnalytics,
  AgentSessionDetail,
  AgentSessionListResponse,
  AgentSessionsPageData,
  AgentSessionUsageSummary,
  AgentSessionViewerScope,
} from "@repo/api/src/types/agent-session";
import type {
  AgentSessionEventsPage,
  AgentSessionEventsPageRequest,
} from "@repo/api/src/types/agent-session-events-page";
import type { RenameAgentSessionRequest } from "@repo/api/src/types/agent-session-field-mutation";
import type { AgentSessionKeysetListPage } from "@repo/api/src/types/agent-session-list-contract";
import { AgentSessionUsageAttribution } from "@repo/api/src/types/agent-session-usage-attribution";
import type { AgentSessionComparisonMode } from "@repo/api/src/types/agent-session-usage-comparison";
import type { ArtifactActivityFeedResult } from "@repo/api/src/types/artifact-activity-feed";
import {
  type ArtifactCollaboratorBatchResponse,
  CollaboratorArtifactType,
} from "@repo/api/src/types/artifact-collaborators";
import type { UpdateArtifactPriorityRequest } from "@repo/api/src/types/artifact-priority-mutation";
import type { ListPageGroups } from "@repo/api/src/types/list-page-contract";
import { buildSessionListQueryUrlParams } from "@repo/api/src/types/list-query-client-requests";
import type { ReadInitiator } from "@repo/api/src/types/read-initiator";
import { ReadSource } from "@repo/api/src/types/read-source";
import { ApiError } from "../../shared/api/api-error";
import { readArtifactCollaborators } from "../../shared/lib/artifact-collaborators";
import { buildSearchParams } from "../../shared/lib/format-utils";
import { withReadSource } from "../../shared/lib/read-source";
import { reflectToSettled } from "../../shared/lib/reflect-settled";
import {
  type AgentSessionCustomFieldValuesRead,
  httpAgentSessionCustomFieldValuesRead,
} from "./agent-session-custom-field-values";
import {
  type AgentSessionBulkPriorityWrite,
  type AgentSessionPriorityTransport,
  httpAgentSessionPriorityWrites,
} from "./agent-session-priority-writes";
import {
  type AgentSessionsKeysetGroupsRequest,
  type AgentSessionsKeysetRequest,
  readAgentSessionsKeysetGroups,
  readAgentSessionsKeysetPage,
} from "./agent-sessions-keyset";

export type AgentSessionQueryFilters = {
  componentSlug?: string;
  startDate?: string;
  endDate?: string;
  completedAfter?: string;
  harness?: string;
  status?: string;
  userId?: string;
  statuses?: string[];
  userIds?: string[];
  repositories?: string[];
  harnesses?: string[];
  models?: string[];
  autonomyTiers?: string[];
  costBuckets?: string[];
  changePresence?: string[];
  prAssociation?: string[];
  quality?: SessionQuality;
  search?: string;
  listSearch?: string;
  viewerScope?: AgentSessionViewerScope;
  teamId?: string;
  projectId?: string;
  projectIds?: string[];
  countOnly?: boolean;
  limit?: number;
  offset?: number;
  sortBy?: string;
  sortDir?: "asc" | "desc";
  sorts?: string[];
};

export type AgentSessionUsageQueryFilters = AgentSessionQueryFilters & {
  comparison?: AgentSessionComparisonMode;
};

export type AgentSessionsChange = { sessionId?: string };

export type AgentSessionsReadOptions = {
  signal?: AbortSignal;
  readInitiator?: ReadInitiator;
};

export const AgentSessionCapability = {
  ActivityPage: "activityPage",
  Collaborators: "collaborators",
  CustomFieldValues: "customFieldValues",
  EventsPage: "eventsPage",
  LinkedArtifacts: "linkedArtifacts",
  Rename: "renameSession",
  SessionInvocationTree: "sessionInvocationTree",
  UpdatePriority: "updatePriority",
} as const;
export type AgentSessionCapability =
  (typeof AgentSessionCapability)[keyof typeof AgentSessionCapability];

export type AgentSessionCapabilities = Readonly<
  Record<AgentSessionCapability, boolean>
>;

export type AgentSessionsDataSource = AgentSessionCustomFieldValuesRead &
  AgentSessionBulkPriorityWrite & {
    supportsComponentScope?: boolean;
    scope: string;
    cancelsInFlightReads?: boolean;
    capabilitiesForSession?(id: string): AgentSessionCapabilities;
    list(
      filters: AgentSessionQueryFilters,
      options?: AgentSessionsReadOptions
    ): Promise<AgentSessionListResponse>;
    listPage(
      request: AgentSessionsKeysetRequest,
      options?: AgentSessionsReadOptions
    ): Promise<AgentSessionKeysetListPage>;
    listGroups(
      request: AgentSessionsKeysetGroupsRequest,
      options?: AgentSessionsReadOptions
    ): Promise<ListPageGroups>;
    detail(
      id: string,
      options?: AgentSessionsReadOptions
    ): Promise<AgentSessionDetail>;
    collaborators?(
      artifactIds: readonly string[]
    ): Promise<ArtifactCollaboratorBatchResponse | null>;
    usage(
      filters: AgentSessionUsageQueryFilters,
      options?: AgentSessionsReadOptions
    ): Promise<AgentSessionUsageSummary>;
    analytics(
      filters: AgentSessionQueryFilters,
      options?: AgentSessionsReadOptions
    ): Promise<AgentSessionAnalytics>;
    pageData(
      filters: AgentSessionUsageQueryFilters,
      options?: AgentSessionsReadOptions
    ): Promise<AgentSessionsPageData>;
    eventsPage?(
      request: AgentSessionEventsPageRequest
    ): Promise<AgentSessionEventsPage>;
    sessionInvocationTree?(
      request: AgentComponentInvocationSessionTreeRequest
    ): Promise<AgentComponentInvocationSessionTreePage>;
    activityPage?(
      request: SessionActivityPageRequest
    ): Promise<ArtifactActivityFeedResult>;
    subscribe?(onChange: (change: AgentSessionsChange) => void): () => void;
    updatePriority?(
      id: string,
      input: UpdateArtifactPriorityRequest
    ): Promise<void>;
    renameSession?(id: string, input: RenameAgentSessionInput): Promise<void>;
  };

export type RenameAgentSessionInput = RenameAgentSessionRequest;

type AgentSessionsHttpClient = AgentSessionPriorityTransport & {
  get<T>(path: string, options?: RequestInit): Promise<T>;
  patch?<T>(path: string, body: unknown): Promise<T>;
  honorsAbortSignal?: boolean;
};

function sessionInvocationTreePath(
  request: AgentComponentInvocationSessionTreeRequest
): string {
  const path = `/agent-sessions/${request.sessionId}/invocation-tree`;
  return request.cursor === undefined || request.cursor.length === 0
    ? path
    : `${path}?cursor=${encodeURIComponent(request.cursor)}`;
}

function withListQuery(
  path: string,
  filters: AgentSessionUsageQueryFilters
): string {
  const {
    countOnly: _countOnly,
    search: _search,
    listSearch,
    comparison: _comparison,
    ...cloudFilters
  } = filters;
  const listFilters = listSearch
    ? { ...cloudFilters, search: listSearch }
    : cloudFilters;
  const qs = buildSearchParams(
    buildSessionListQueryUrlParams(listFilters) ?? listFilters
  ).toString();
  return qs ? `${path}?${qs}` : path;
}

export const USAGE_STRIPPED_FILTER_KEYS = [
  "countOnly",
  "limit",
  "listSearch",
  "offset",
  "search",
  "sortBy",
  "sortDir",
  "sorts",
] as const;

function toBaseFilters(
  filters: AgentSessionQueryFilters
): AgentSessionQueryFilters {
  const {
    countOnly: _countOnly,
    search: _search,
    listSearch: _listSearch,
    limit: _limit,
    offset: _offset,
    sortBy: _sortBy,
    sortDir: _sortDir,
    sorts: _sorts,
    ...baseFilters
  } = filters;
  return baseFilters;
}

function withBaseQuery(
  path: string,
  filters: AgentSessionQueryFilters
): string {
  const qs = buildSearchParams(toBaseFilters(filters)).toString();
  return qs ? `${path}?${qs}` : path;
}

export function sessionsExportPath(filters: AgentSessionQueryFilters): string {
  return withBaseQuery("/agent-sessions/export", filters);
}

function withUsageQuery(
  path: string,
  filters: AgentSessionUsageQueryFilters
): string {
  const { comparison, ...rest } = filters;
  const qs = buildSearchParams({
    ...toBaseFilters(rest),
    ...(comparison ? { comparison } : {}),
    attribution: AgentSessionUsageAttribution.Omit,
  }).toString();
  return qs ? `${path}?${qs}` : path;
}

export function createHttpAgentSessionsDataSource(
  api: AgentSessionsHttpClient
): AgentSessionsDataSource {
  const patch = api.patch;
  const capabilities = {
    ...HTTP_AGENT_SESSION_CAPABILITIES,
    [AgentSessionCapability.Rename]: patch !== undefined,
    [AgentSessionCapability.UpdatePriority]: patch !== undefined,
  } satisfies AgentSessionCapabilities;
  return {
    scope: HTTP_DATA_SOURCE_SCOPE,
    capabilitiesForSession: () => capabilities,
    supportsComponentScope: true,
    cancelsInFlightReads: api.honorsAbortSignal ?? true,
    list: async (filters) =>
      withReadSource(
        requireComponentScope(
          await api.get<AgentSessionListResponse>(
            withListQuery("/agent-sessions", filters)
          ),
          filters
        ),
        ReadSource.Cloud
      ),
    listPage: async (request) =>
      requireComponentScope(
        await readAgentSessionsKeysetPage(api, request),
        request.filters
      ),
    listGroups: (request) => readAgentSessionsKeysetGroups(api, request),
    detail: (id) => api.get<AgentSessionDetail>(`/agent-sessions/${id}`),
    collaborators: (artifactIds) =>
      readArtifactCollaborators(
        api,
        CollaboratorArtifactType.Session,
        artifactIds
      ),
    eventsPage: (request) =>
      api.get<AgentSessionEventsPage>(sessionEventsPagePath(request)),
    sessionInvocationTree: (request) =>
      api.get<AgentComponentInvocationSessionTreePage>(
        sessionInvocationTreePath(request)
      ),
    activityPage: (request) =>
      api.get<ArtifactActivityFeedResult>(sessionActivityPagePath(request)),
    ...httpAgentSessionCustomFieldValuesRead(api),
    ...httpAgentSessionPriorityWrites(api),
    ...(patch
      ? {
          renameSession: async (id: string, input: RenameAgentSessionInput) => {
            await patch(`/agent-sessions/${id}`, input);
          },
        }
      : {}),
    usage: (filters, options) =>
      readUsageSummary(api, filters, options?.signal),
    analytics: (filters, options) =>
      api.get<AgentSessionAnalytics>(
        withBaseQuery("/agent-sessions/analytics", filters),
        requestInitFor(options?.signal)
      ),
    pageData: async (filters, options) => {
      const signal = options?.signal;
      const listPromise = api.get<AgentSessionListResponse>(
        withListQuery("/agent-sessions", filters),
        requestInitFor(signal)
      );
      const usageResultPromise = reflectToSettled(
        readUsageSummary(api, filters, signal)
      );
      const list = withReadSource(
        requireComponentScope(await listPromise, filters),
        ReadSource.Cloud
      );
      const usageResult = await usageResultPromise;
      if (usageResult.status === "rejected") {
        return { list, usageError: true };
      }
      return { list, usage: usageResult.value };
    },
  };
}

async function readUsageSummary(
  api: AgentSessionsHttpClient,
  filters: AgentSessionUsageQueryFilters,
  signal?: AbortSignal
): Promise<AgentSessionUsageSummary> {
  const read = () =>
    api.get<AgentSessionUsageSummary>(
      withUsageQuery("/agent-sessions/usage", filters),
      requestInitFor(signal)
    );
  try {
    return requireComponentScope(await read(), filters);
  } catch (error) {
    signal?.throwIfAborted();
    if (!(error instanceof ApiError && error.status === 400)) {
      throw error;
    }
    const { comparison: _comparison, ...withoutComparison } = filters;
    try {
      return requireComponentScope(
        await api.get<AgentSessionUsageSummary>(
          withBaseQuery("/agent-sessions/usage", withoutComparison),
          requestInitFor(signal)
        ),
        filters
      );
    } catch {
      signal?.throwIfAborted();
      throw error;
    }
  }
}

export const HTTP_DATA_SOURCE_SCOPE = "http";

const HTTP_AGENT_SESSION_CAPABILITIES: AgentSessionCapabilities = {
  [AgentSessionCapability.ActivityPage]: true,
  [AgentSessionCapability.Collaborators]: true,
  [AgentSessionCapability.CustomFieldValues]: true,
  [AgentSessionCapability.EventsPage]: true,
  [AgentSessionCapability.LinkedArtifacts]: true,
  [AgentSessionCapability.Rename]: true,
  [AgentSessionCapability.SessionInvocationTree]: true,
  [AgentSessionCapability.UpdatePriority]: true,
};

export function agentSessionSourceSupports(
  source: AgentSessionsDataSource,
  id: string,
  capability: AgentSessionCapability
): boolean {
  const projected = source.capabilitiesForSession?.(id);
  if (projected) {
    return projected[capability];
  }
  switch (capability) {
    case AgentSessionCapability.ActivityPage:
      return source.activityPage !== undefined;
    case AgentSessionCapability.Collaborators:
      return source.collaborators !== undefined;
    case AgentSessionCapability.CustomFieldValues:
      return source.customFieldValues !== undefined;
    case AgentSessionCapability.EventsPage:
      return source.eventsPage !== undefined;
    case AgentSessionCapability.LinkedArtifacts:
      return false;
    case AgentSessionCapability.Rename:
      return source.renameSession !== undefined;
    case AgentSessionCapability.SessionInvocationTree:
      return source.sessionInvocationTree !== undefined;
    case AgentSessionCapability.UpdatePriority:
      return source.updatePriority !== undefined;
    default: {
      const exhaustive: never = capability;
      return exhaustive;
    }
  }
}

function requestInitFor(
  signal: AbortSignal | undefined
): RequestInit | undefined {
  return signal ? { signal } : undefined;
}

export function sessionEventsPagePath(
  request: AgentSessionEventsPageRequest
): string {
  const params = new URLSearchParams();
  if (request.cursor) {
    params.set("cursor", request.cursor);
  }
  if (request.limit !== undefined) {
    params.set("limit", String(request.limit));
  }
  const qs = params.toString();
  return `/agent-sessions/${encodeURIComponent(request.id)}/events${qs ? `?${qs}` : ""}`;
}

export type SessionActivityPageRequest = {
  sessionId: string;
  cursor?: string;
  limit: number;
};

function sessionActivityPagePath(request: SessionActivityPageRequest): string {
  const params = new URLSearchParams({ limit: String(request.limit) });
  if (request.cursor) {
    params.set("cursor", request.cursor);
  }
  return `/agent-sessions/${encodeURIComponent(request.sessionId)}/activity?${params.toString()}`;
}

export function requireComponentScope<T extends { componentScope?: string }>(
  result: T,
  filters: AgentSessionQueryFilters
): T {
  if (
    filters.componentSlug &&
    result.componentScope !== filters.componentSlug
  ) {
    throw new Error("Component-scoped sessions unavailable");
  }
  return result;
}
