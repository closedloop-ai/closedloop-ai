import type { SessionQuality } from "@repo/api/src/agent-session-filters";
import type {
  AgentComponentInvocationSessionTreePage,
  AgentComponentInvocationSessionTreeRequest,
} from "@repo/api/src/types/agent-component-invocation-session-tree";
import type {
  AgentSessionAnalytics,
  AgentSessionDetail,
  AgentSessionHarnessBreakdown,
  AgentSessionListItem,
  AgentSessionListResponse,
  AgentSessionsPageData,
  AgentSessionUsageByModel,
  AgentSessionUsageSummary,
} from "@repo/api/src/types/agent-session";
import type {
  AgentSessionEventsPage,
  AgentSessionEventsPageRequest,
} from "@repo/api/src/types/agent-session-events-page";
import type {
  AgentSessionAgentTypeBreakdown,
  AgentSessionRepositoryBreakdown,
  AgentSessionToolBreakdown,
} from "@repo/api/src/types/agent-session-usage-breakdown";
import type { AgentSessionComparisonMode } from "@repo/api/src/types/agent-session-usage-comparison";
import {
  LIST_PAGE_CAPABILITY,
  type ListPageGroups,
} from "@repo/api/src/types/list-page-contract";
import type { ListQueryExpression } from "@repo/api/src/types/list-query-expression";
import type {
  LocalSessionsListPageRefusal,
  LocalSessionsListPageResult,
} from "./local-sessions-list-page.js";

export const SHARED_AGENT_SESSIONS_IPC_CHANNELS = {
  list: "desktop:shared-agent-sessions:list",
  listPage: "desktop:shared-agent-sessions:list-page",
  listGroups: "desktop:shared-agent-sessions:list-groups",
  detail: "desktop:shared-agent-sessions:detail",
  usage: "desktop:shared-agent-sessions:usage",
  analytics: "desktop:shared-agent-sessions:analytics",
  pageData: "desktop:shared-agent-sessions:page-data",
  events: "desktop:shared-agent-sessions:events",
  invocationTree: "desktop:shared-agent-sessions:invocation-tree",
  cancelRead: "desktop:shared-agent-sessions:cancel-read",
} as const;

export type SharedAgentSessionsIpcChannel =
  (typeof SHARED_AGENT_SESSIONS_IPC_CHANNELS)[keyof typeof SHARED_AGENT_SESSIONS_IPC_CHANNELS];

export const SHARED_AGENT_SESSIONS_IPC_CHANNEL_LIST: readonly SharedAgentSessionsIpcChannel[] =
  Object.values(SHARED_AGENT_SESSIONS_IPC_CHANNELS);

export const DESKTOP_LOCAL_SESSION_AUTHOR_LABEL = "Local Desktop session";

export type SharedAgentSessionsQuery = {
  componentSlug?: string;
  startDate?: string;
  endDate?: string;
  completedAfter?: string;
  harness?: string;
  status?: string;
  search?: string;
  userId?: string;
  teamId?: string;
  projectId?: string;
  statuses?: readonly string[];
  userIds?: readonly string[];
  repositories?: readonly string[];
  harnesses?: readonly string[];
  models?: readonly string[];
  autonomyTiers?: readonly string[];
  costBuckets?: readonly string[];
  changePresence?: readonly string[];
  prAssociation?: readonly string[];
  priorities?: readonly string[];
  quality?: SessionQuality;
  countOnly?: boolean;
  limit?: number;
  offset?: number;
  sortBy?: string;
  sortDir?: "asc" | "desc";
  sorts?: readonly string[];
  listQuery?: ListQueryExpression;
  group?: SharedAgentSessionsGroupRequest;
  comparison?: AgentSessionComparisonMode;
};

export type SharedAgentSessionsGroupRequest = {
  groupBy: string;
  groupKey: string;
  secondaryGroupBy?: string;
  secondaryGroupKey?: string;
};

export type SharedAgentSessionsListRequest = SharedAgentSessionsQuery & {
  ids?: readonly string[];
};

export type SharedAgentSessionsListPageRequest =
  SharedAgentSessionsListRequest & { cursor?: string };

export type SharedAgentSessionsListPageResult =
  LocalSessionsListPageResult<AgentSessionListItem>;

export type SharedAgentSessionsListGroupsRequest =
  SharedAgentSessionsListRequest & {
    groupBy: string;
    secondaryGroupBy?: string;
  };

export type SharedAgentSessionsListGroupsResult =
  | { groups: ListPageGroups }
  | { refused: LocalSessionsListPageRefusal };

export type SharedAgentSessionsCancelReadRequest = {
  cancellationToken?: string;
};

export type SharedAgentSessionsCancelReadResult = {
  requested: boolean;
};

export type SharedAgentSessionListItem = AgentSessionListItem;
export type SharedAgentSessionListResponse = AgentSessionListResponse;
export type SharedAgentSessionDetail = AgentSessionDetail;
export type SharedAgentSessionUsageSummary = AgentSessionUsageSummary;
export type SharedAgentSessionUsageByModel = AgentSessionUsageByModel;
export type SharedAgentSessionHarnessBreakdown = AgentSessionHarnessBreakdown;
export type SharedAgentSessionToolBreakdown = AgentSessionToolBreakdown;
export type SharedAgentSessionAgentTypeBreakdown =
  AgentSessionAgentTypeBreakdown;
export type SharedAgentSessionRepositoryBreakdown =
  AgentSessionRepositoryBreakdown;
export type SharedAgentSessionAnalytics = AgentSessionAnalytics;
export type SharedAgentSessionsPageDataResponse = AgentSessionsPageData;
export type SharedAgentSessionEventsPageRequest = AgentSessionEventsPageRequest;
export type SharedAgentSessionEventsPage = AgentSessionEventsPage;
export type SharedAgentSessionInvocationTreeRequest =
  AgentComponentInvocationSessionTreeRequest;
export type SharedAgentSessionInvocationTreePage =
  AgentComponentInvocationSessionTreePage;

export const SHARED_AGENT_SESSIONS_NOT_FOUND_CODE =
  "LOCAL_AGENT_SESSION_NOT_FOUND" as const;
export const SHARED_AGENT_SESSIONS_SOURCE_ERROR_CODE =
  "LOCAL_AGENT_SESSIONS_SOURCE_ERROR" as const;
export const SHARED_AGENT_SESSIONS_TRANSIENT_ERROR_CODE =
  "LOCAL_AGENT_SESSIONS_SOURCE_TRANSIENT" as const;

export function emptySharedAgentSessionsListResponse(): SharedAgentSessionListResponse {
  return {
    items: [],
    total: 0,
    viewerScope: "self",
  };
}

export function emptySharedAgentSessionsListPageResult(): SharedAgentSessionsListPageResult {
  return {
    page: {
      items: [],
      total: 0,
      hasMore: false,
      pageInfo: {
        capability: LIST_PAGE_CAPABILITY,
        limit: 0,
        now: new Date().toISOString(),
      },
    },
  };
}

export function emptySharedAgentSessionsListGroupsResult(): SharedAgentSessionsListGroupsResult {
  return {
    groups: {
      groups: [],
      total: 0,
      pageInfo: {
        capability: LIST_PAGE_CAPABILITY,
        limit: 0,
        now: new Date().toISOString(),
      },
    },
  };
}

export function emptySharedAgentSessionsUsageSummary(): SharedAgentSessionUsageSummary {
  return {
    viewerScope: "self",
    totalSessions: 0,
    earliestSessionAt: null,
    latestSessionAt: null,
    totalInputTokens: 0,
    totalOutputTokens: 0,
    totalCacheReadTokens: 0,
    totalCacheWriteTokens: 0,
    totalEstimatedCost: 0,
    subscriptionEstimatedCost: 0,
    apiEstimatedCost: 0,
    meteredEstimatedCost: 0,
    unknownEstimatedCost: 0,
    byUser: [],
    byModel: [],
    byHarness: [],
    byRepository: [],
    lastSyncTargets: [],
  };
}

export function emptySharedAgentSessionsAnalytics(): SharedAgentSessionAnalytics {
  return {
    viewerScope: "self",
    byTool: [],
    byAgentType: [],
    byRepository: [],
    byProject: [],
  };
}

export function emptySharedAgentSessionsPageDataResponse(): SharedAgentSessionsPageDataResponse {
  return {
    list: emptySharedAgentSessionsListResponse(),
    usage: emptySharedAgentSessionsUsageSummary(),
  };
}

export const UNKNOWN_HARNESS_BUCKET = "unknown";
