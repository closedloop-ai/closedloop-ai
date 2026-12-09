import type { SessionQuality } from "@repo/api/src/agent-session-filters";
import type { ListQueryExecution } from "@repo/api/src/types/list-query-observability";
import type { PriorityFilterValue } from "@repo/api/src/types/priority-filter";
import type { BasicUser } from "@repo/api/src/types/user";
import type { SessionDateWindowField } from "../../shared/session-date-window-contract.js";
import type {
  SharedAgentSessionListResponse,
  SharedAgentSessionsListRequest,
} from "../../shared/shared-agent-sessions-contract.js";
import type { LocalSessionGrouping } from "../session/shared-agent-sessions-groups.js";

export type SessionCursorRow = {
  id: string;
  updated_at: string;
};

export type SessionUpdateCursorRow = SessionCursorRow & {
  created_at: string | null;
};

export type SessionWalkCursorRow = SessionCursorRow & {
  created_at?: string | null;
};

export const SessionListCursorSortKey = {
  LastActivity: "lastActivity",
  Started: "started",
  Updated: "updated",
} as const;
export type SessionListCursorSortKey =
  (typeof SessionListCursorSortKey)[keyof typeof SessionListCursorSortKey];

export type SessionListCursorPageRequest = {
  quality?: SessionQuality;
  repositories?: readonly string[];
  componentSessionIds?: readonly string[];
  limit: number;
  offset: number;
  sortBy: SessionListCursorSortKey;
  sortDir: "asc" | "desc";
  startDate?: Date;
  endDate?: Date;
  search?: string;
  statuses?: readonly string[];
  userIds?: readonly string[];
  harness?: string;
  harnesses?: readonly string[];
  models?: readonly string[];
  priorities?: readonly PriorityFilterValue[];
};

export type SessionListCursorFacets = Pick<
  SessionListCursorPageRequest,
  | "userIds"
  | "harness"
  | "harnesses"
  | "models"
  | "priorities"
  | "componentSessionIds"
>;

export type SessionListCursorPage = {
  rows: SessionCursorRow[];
  total: number;
  idleCount?: number;
};

export type LocalSessionListProjectionRequest = {
  request: SharedAgentSessionsListRequest;
  computeTargetId: string | null;
  users: BasicUser[];
};

export type LocalSessionListProjectionResponse =
  SharedAgentSessionListResponse & {
    pendingOutboxAvailable: boolean;
    queryExecution?: ListQueryExecution;
    queryMatchedCount?: number;
    queryScannedCount?: number;
  };

export type SessionRow = {
  id: string;
  name: string | null;
  status: string;
  cwd: string | null;
  model: string | null;
  started_at: string;
  updated_at: string;
  ended_at: string | null;
  awaiting_input_since: string | null;
  metadata: string | null;
  harness: string | null;
  billing_mode: string | null;
  user_id: string | null;
  organization_id: string | null;
};

export type TokenUsageRow = {
  session_id: string;
  model: string;
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
  cache_write_tokens: number;
  cache_write_5m_tokens?: unknown;
  cache_write_1h_tokens?: unknown;
  created_at?: string | null;
  cost_usd_estimated?: number | null;
};

export type AgentSessionUsageAggregateFilters = {
  quality?: SessionQuality;
  harnesses?: readonly string[];
  models?: readonly string[];
  repositories?: readonly string[];
  repositoryPairKeys?: readonly string[];
  componentSessionIds?: readonly string[];
  harness?: string;
  status?: string;
  statuses?: string[];
  userId?: string;
  userIds?: string[];
  startDate?: Date;
  endDate?: Date;
  dateWindowField?: SessionDateWindowField;
};

export type AgentSessionCountFilters = AgentSessionUsageAggregateFilters & {
  completedAfter?: string;
};

export type AgentSessionUsageTokenGroup = {
  billingMode: string | null;
  harness: string | null;
  model: string | null;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  sessionCount: number;
  estimatedCostUsd: number | null;
};

export type AgentSessionUsageAggregate = {
  totalSessions: number;
  earliestSessionAt: string | null;
  latestSessionAt: string | null;
  tokenGroups: AgentSessionUsageTokenGroup[];
  harnessSessionCounts: { harness: string | null; sessionCount: number }[];
  userSessionCounts: { userId: string | null; sessionCount: number }[];
  primaryModelSessionCounts?: { model: string | null; sessionCount: number }[];
  repoSessionCounts: { repositoryFullName: string; sessionCount: number }[];
};

export type AgentSessionAnalyticsToolGroup = {
  toolName: string;
  invocationCount: number;
  errorCount: number;
  sessionCount: number;
};

export type AgentSessionAnalyticsAgentTypeGroup = {
  agentType: string;
  count: number;
  successCount: number;
  failedCount: number;
  durationTotalMs: number;
  durationCount: number;
};

export type AgentSessionAnalyticsRepositoryGroup = {
  repositoryFullName: string;
  sessionCount: number;
  inputTokens: number;
  outputTokens: number;
  estimatedCost: number;
  errorCount: number;
};

export type AgentSessionAnalyticsAggregate = {
  byTool: AgentSessionAnalyticsToolGroup[];
  byAgentType: AgentSessionAnalyticsAgentTypeGroup[];
  byRepository: AgentSessionAnalyticsRepositoryGroup[];
};

export type RepositoryScopedSessionIdsOptions = Partial<
  Pick<
    SessionListCursorPageRequest,
    "startDate" | "endDate" | "limit" | "sortBy" | "sortDir"
  >
>;

export type SessionListProjectionSource = {
  projectSessionList(
    request: LocalSessionListProjectionRequest
  ):
    | LocalSessionListProjectionResponse
    | Promise<LocalSessionListProjectionResponse>;
  countSessionListGroups(
    request: LocalSessionListGroupsRequest
  ): LocalSessionGroupCell[] | Promise<LocalSessionGroupCell[]>;
};

export type LocalSessionListGroupsRequest = {
  request: SharedAgentSessionsListRequest;
  grouping: LocalSessionGrouping;
};

export type LocalSessionGroupCell = {
  key: string | null;
  subkey: string | null;
  count: number;
};

export type SessionListGroupCountRequest = Omit<
  SessionListCursorPageRequest,
  "limit" | "offset" | "sortBy" | "sortDir"
> &
  LocalSessionGrouping;

export type SessionGroupValueCount = {
  value: string | null;
  subvalue: string | null;
  count: number;
};

export const ANALYTICS_AGGREGATE_UNAVAILABLE_MESSAGE =
  "local analytics aggregate unavailable";
