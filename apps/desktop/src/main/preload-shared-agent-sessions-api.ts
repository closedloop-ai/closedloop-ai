import type { DbGuardedChannel } from "../shared/db-host-shutdown-contract.js";
import {
  LOCAL_SESSION_PRIORITY_WRITE_CHANNEL,
  type LocalPriorityWriteRequest,
  type LocalPriorityWriteResult,
} from "../shared/local-priority-write-contract.js";
import type { SharedAgentSessionReadOptions } from "../shared/read-initiator-contract.js";
import {
  SHARED_AGENT_SESSIONS_IPC_CHANNELS,
  type SharedAgentSessionAnalytics,
  type SharedAgentSessionDetail,
  type SharedAgentSessionEventsPage,
  type SharedAgentSessionEventsPageRequest,
  type SharedAgentSessionInvocationTreePage,
  type SharedAgentSessionInvocationTreeRequest,
  type SharedAgentSessionListResponse,
  type SharedAgentSessionsCancelReadResult,
  type SharedAgentSessionsListGroupsRequest,
  type SharedAgentSessionsListGroupsResult,
  type SharedAgentSessionsListPageRequest,
  type SharedAgentSessionsListPageResult,
  type SharedAgentSessionsListRequest,
  type SharedAgentSessionsPageDataResponse,
  type SharedAgentSessionsQuery,
  type SharedAgentSessionUsageSummary,
} from "../shared/shared-agent-sessions-contract.js";

type InvokeLiveDb = <TResult>(
  channel: DbGuardedChannel,
  ...args: unknown[]
) => Promise<TResult>;

export function createSharedAgentSessionsPreloadApi(
  invokeLiveDb: InvokeLiveDb
) {
  return {
    componentScopeVersion: 1,
    list: (request?: SharedAgentSessionsListRequest) =>
      invokeLiveDb<SharedAgentSessionListResponse>(
        SHARED_AGENT_SESSIONS_IPC_CHANNELS.list,
        request
      ),
    listPage: (request: SharedAgentSessionsListPageRequest) =>
      invokeLiveDb<SharedAgentSessionsListPageResult>(
        SHARED_AGENT_SESSIONS_IPC_CHANNELS.listPage,
        request
      ),
    listGroups: (request: SharedAgentSessionsListGroupsRequest) =>
      invokeLiveDb<SharedAgentSessionsListGroupsResult>(
        SHARED_AGENT_SESSIONS_IPC_CHANNELS.listGroups,
        request
      ),
    detail: (id: string, options?: SharedAgentSessionReadOptions) =>
      invokeLiveDb<SharedAgentSessionDetail | null>(
        SHARED_AGENT_SESSIONS_IPC_CHANNELS.detail,
        id,
        ...(options === undefined ? [] : [options])
      ),
    usage: (request?: SharedAgentSessionsQuery) =>
      invokeLiveDb<SharedAgentSessionUsageSummary>(
        SHARED_AGENT_SESSIONS_IPC_CHANNELS.usage,
        request
      ),
    analytics: (request?: SharedAgentSessionsQuery) =>
      invokeLiveDb<SharedAgentSessionAnalytics>(
        SHARED_AGENT_SESSIONS_IPC_CHANNELS.analytics,
        request
      ),
    pageData: (request?: SharedAgentSessionsListRequest) =>
      invokeLiveDb<SharedAgentSessionsPageDataResponse>(
        SHARED_AGENT_SESSIONS_IPC_CHANNELS.pageData,
        request
      ),
    eventsPage: (request: SharedAgentSessionEventsPageRequest) =>
      invokeLiveDb<SharedAgentSessionEventsPage | null>(
        SHARED_AGENT_SESSIONS_IPC_CHANNELS.events,
        request
      ),
    invocationTree: (request: SharedAgentSessionInvocationTreeRequest) =>
      invokeLiveDb<SharedAgentSessionInvocationTreePage | null>(
        SHARED_AGENT_SESSIONS_IPC_CHANNELS.invocationTree,
        request
      ),
    cancelRead: (token?: string) =>
      invokeLiveDb<SharedAgentSessionsCancelReadResult>(
        SHARED_AGENT_SESSIONS_IPC_CHANNELS.cancelRead,
        { cancellationToken: token }
      ),
    updatePriority: (request: LocalPriorityWriteRequest) =>
      invokeLiveDb<LocalPriorityWriteResult>(
        LOCAL_SESSION_PRIORITY_WRITE_CHANNEL,
        request
      ),
  };
}
