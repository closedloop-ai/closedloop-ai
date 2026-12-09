import { BranchListPageMode } from "@repo/api/src/types/branch-list-contract";
import {
  BranchTraceUnavailableReason,
  unavailableBranchTraceResult,
} from "@repo/api/src/types/branch-trace";
import {
  AGENT_COMPONENT_INSTALL_INSPECT_CHANNEL,
  AGENT_COMPONENT_INSTALL_WRITE_CHANNEL,
  AgentComponentInstallFailure,
  type AgentComponentInstallWriteResult,
} from "../../shared/agent-component-install-contract.js";
import { AgentDashboardDbIpcChannel } from "../../shared/agent-dashboard-db-ipc-channel.js";
import type {
  DashboardCoreFeatures,
  SessionPageRequest,
  WorkflowQueryData,
} from "../../shared/agent-db-contract.js";
import {
  LOCAL_BRANCH_PRIORITY_WRITE_CHANNEL,
  LOCAL_SESSION_PRIORITY_WRITE_CHANNEL,
  type LocalPriorityWriteResult,
  LocalPriorityWriteStatus,
} from "../../shared/local-priority-write-contract.js";
import {
  emptyAgentComponentsListResponse,
  emptyAgentComponentsPageDataResponse,
  SHARED_AGENT_COMPONENTS_IPC_CHANNELS,
} from "../../shared/shared-agent-components-contract.js";
import {
  emptySharedAgentSessionsAnalytics,
  emptySharedAgentSessionsListGroupsResult,
  emptySharedAgentSessionsListPageResult,
  emptySharedAgentSessionsListResponse,
  emptySharedAgentSessionsPageDataResponse,
  emptySharedAgentSessionsUsageSummary,
  SHARED_AGENT_SESSIONS_IPC_CHANNEL_LIST,
  SHARED_AGENT_SESSIONS_IPC_CHANNELS,
  type SharedAgentSessionsCancelReadResult,
  type SharedAgentSessionsIpcChannel,
} from "../../shared/shared-agent-sessions-contract.js";
import {
  emptySharedBranchesAnalytics,
  emptySharedBranchesListResponse,
  emptySharedBranchesUsageSummary,
  SHARED_BRANCHES_IPC_CHANNEL_LIST,
  SHARED_BRANCHES_IPC_CHANNELS,
  type SharedBranchesIpcChannel,
} from "../../shared/shared-branches-contract.js";
import {
  THREAD_VIEWED_CHANNEL,
  type ThreadViewedResult,
} from "../../shared/thread-viewership-contract.js";
import { emptySharedBranchesServerPage } from "../branch/branch-server-page-query.js";
import { coerceSharedBranchesQuery } from "./agent-dashboard-ipc-coercion.js";

export const DESIGN_SYSTEM_DB_IPC_CHANNELS = [
  AgentDashboardDbIpcChannel.GetSessions,
  AgentDashboardDbIpcChannel.GetSessionsPage,
  AgentDashboardDbIpcChannel.GetKanbanPages,
  AgentDashboardDbIpcChannel.GetSession,
  AgentDashboardDbIpcChannel.GetSessionDetails,
  AgentDashboardDbIpcChannel.GetAgents,
  AgentDashboardDbIpcChannel.GetEvents,
  AgentDashboardDbIpcChannel.GetDashboardSummary,
  AgentDashboardDbIpcChannel.GetSessionsWithDetails,
  AgentDashboardDbIpcChannel.GetEventFeed,
  AgentDashboardDbIpcChannel.GetEventsWithSession,
  AgentDashboardDbIpcChannel.GetEventCountByType,
  AgentDashboardDbIpcChannel.GetTokenAnalytics,
  AgentDashboardDbIpcChannel.GetInsights,
  AgentDashboardDbIpcChannel.GetAgentHierarchy,
  AgentDashboardDbIpcChannel.GetAnalytics,
  AgentDashboardDbIpcChannel.GetWorkflowData,
  AgentDashboardDbIpcChannel.GetCoreFeatures,
  AgentDashboardDbIpcChannel.GetSkills,
  AgentDashboardDbIpcChannel.GetTools,
  AgentDashboardDbIpcChannel.GetSubagents,
  AgentDashboardDbIpcChannel.GetPlans,
  AgentDashboardDbIpcChannel.GetPullRequests,
  AgentDashboardDbIpcChannel.GetAllSkills,
  AgentDashboardDbIpcChannel.GetSkillInvocations,
  AgentDashboardDbIpcChannel.GetPrStats,
  AgentDashboardDbIpcChannel.GetPrSessions,
  AgentDashboardDbIpcChannel.GetPrList,
  AgentDashboardDbIpcChannel.OpenPr,
  AgentDashboardDbIpcChannel.GetDiagnostics,
  AgentDashboardDbIpcChannel.GetComponentModelTrend,
  AgentDashboardDbIpcChannel.GetSubagentFrequency,
  AgentDashboardDbIpcChannel.IsSkillLoaded,
  SHARED_AGENT_COMPONENTS_IPC_CHANNELS.list,
  SHARED_AGENT_COMPONENTS_IPC_CHANNELS.detail,
  SHARED_AGENT_COMPONENTS_IPC_CHANNELS.frequency,
  SHARED_AGENT_COMPONENTS_IPC_CHANNELS.pageData,
  SHARED_AGENT_COMPONENTS_IPC_CHANNELS.versionUsage,
  THREAD_VIEWED_CHANNEL,
  LOCAL_SESSION_PRIORITY_WRITE_CHANNEL,
  LOCAL_BRANCH_PRIORITY_WRITE_CHANNEL,
  AGENT_COMPONENT_INSTALL_INSPECT_CHANNEL,
  AGENT_COMPONENT_INSTALL_WRITE_CHANNEL,
] as const;

type DesignSystemDbIpcChannel = (typeof DESIGN_SYSTEM_DB_IPC_CHANNELS)[number];

const EMPTY_DASHBOARD_SUMMARY = {
  totalSessions: 0,
  activeSessions: 0,
  totalAgents: 0,
  totalEvents: 0,
  eventTypeCount: 0,
  totalTokens: 0,
  recentSessions: [],
};

const EMPTY_TOKEN_ANALYTICS = {
  totalInputTokens: 0,
  totalOutputTokens: 0,
  totalCacheReadTokens: 0,
  totalCacheWriteTokens: 0,
  windowDays: 0,
  byModel: [],
  byDay: [],
};

const EMPTY_ANALYTICS = {
  tokens: EMPTY_TOKEN_ANALYTICS,
  eventsByType: [],
  toolUsage: [],
  dailyEvents: [],
  sessionsByStatus: [],
  agentsByStatus: [],
  agentsByType: [],
  totalSessions: 0,
  totalAgents: 0,
  totalEvents: 0,
};

const EMPTY_WORKFLOW_DATA = {
  stats: {
    totalSessions: 0,
    totalAgents: 0,
    totalSubagents: 0,
    avgSubagents: 0,
    successRate: 0,
    avgDepth: 0,
    avgDurationSec: 0,
    totalCompactions: 0,
    avgCompactions: 0,
  },
  orchestration: {
    sessionCount: 0,
    mainCount: 0,
    subagentTypes: [],
    outcomes: [],
    compactions: { total: 0, sessions: 0 },
  },
  effectiveness: [],
} satisfies WorkflowQueryData;

const EMPTY_CORE_FEATURES = {
  skills: [],
  tools: [],
  subagents: [],
  plans: [],
  pullRequests: [],
} satisfies DashboardCoreFeatures;

const EMPTY_PR_STATS = {
  totalPrs: 0,
  sessionsWithPrs: 0,
  repos: 0,
};

const EMPTY_DIAGNOSTICS = {
  repos: [],
  backfill: {
    artifactLinks: { totalScanned: 0, lastScannedAt: null },
  },
  linkStats: [],
  linkTotals: { totalLinks: 0, linkedSessions: 0, linkedArtifacts: 0 },
};

function resolveDisabledAgentDashboardDbIpcResponse(
  channel: DesignSystemDbIpcChannel,
  args: unknown[]
): unknown {
  switch (channel) {
    case AgentDashboardDbIpcChannel.GetDashboardSummary:
      return EMPTY_DASHBOARD_SUMMARY;
    case AgentDashboardDbIpcChannel.GetSessionsPage:
      return emptySessionPage(args[0]);
    case AgentDashboardDbIpcChannel.GetKanbanPages:
      return emptyKanbanPages(args[0], args[1]);
    case AgentDashboardDbIpcChannel.GetTokenAnalytics:
      return EMPTY_TOKEN_ANALYTICS;
    case AgentDashboardDbIpcChannel.GetInsights:
      return emptyInsightsResponse(args[0]);
    case AgentDashboardDbIpcChannel.GetAnalytics:
      return EMPTY_ANALYTICS;
    case AgentDashboardDbIpcChannel.GetWorkflowData:
      return EMPTY_WORKFLOW_DATA;
    case AgentDashboardDbIpcChannel.GetCoreFeatures:
      return EMPTY_CORE_FEATURES;
    case AgentDashboardDbIpcChannel.GetPrStats:
      return EMPTY_PR_STATS;
    case AgentDashboardDbIpcChannel.GetSession:
    case AgentDashboardDbIpcChannel.GetSessionDetails:
      return undefined;
    case AgentDashboardDbIpcChannel.OpenPr:
      return undefined;
    case AgentDashboardDbIpcChannel.GetDiagnostics:
      return EMPTY_DIAGNOSTICS;
    case AgentDashboardDbIpcChannel.GetComponentModelTrend:
      return { componentKind: "", componentKey: "", windowDays: 0, points: [] };
    case AgentDashboardDbIpcChannel.GetSubagentFrequency:
      return { subagentKey: "", windowDays: 0, points: [] };
    case AgentDashboardDbIpcChannel.IsSkillLoaded:
      return {
        skillKey: "",
        existsInInventory: false,
        hasUsage: false,
        totalInvocations: 0,
        lastUsedAt: null,
      };
    case SHARED_AGENT_COMPONENTS_IPC_CHANNELS.list:
      return emptyAgentComponentsListResponse();
    case SHARED_AGENT_COMPONENTS_IPC_CHANNELS.detail:
      return null;
    case SHARED_AGENT_COMPONENTS_IPC_CHANNELS.pageData:
      return emptyAgentComponentsPageDataResponse();
    case SHARED_AGENT_COMPONENTS_IPC_CHANNELS.versionUsage:
    case SHARED_AGENT_COMPONENTS_IPC_CHANNELS.frequency:
      return null;
    case THREAD_VIEWED_CHANNEL:
      return { recorded: false } satisfies ThreadViewedResult;
    case LOCAL_SESSION_PRIORITY_WRITE_CHANNEL:
    case LOCAL_BRANCH_PRIORITY_WRITE_CHANNEL:
      return {
        status: LocalPriorityWriteStatus.NotFound,
      } satisfies LocalPriorityWriteResult;
    case AGENT_COMPONENT_INSTALL_INSPECT_CHANNEL:
    case AGENT_COMPONENT_INSTALL_WRITE_CHANNEL:
      return {
        ok: false,
        reason: AgentComponentInstallFailure.Unavailable,
      } satisfies AgentComponentInstallWriteResult;
    default:
      return [];
  }
}

function resolveDisabledSharedAgentSessionsIpcResponse(
  channel: SharedAgentSessionsIpcChannel
): unknown {
  switch (channel) {
    case SHARED_AGENT_SESSIONS_IPC_CHANNELS.list:
      return emptySharedAgentSessionsListResponse();
    case SHARED_AGENT_SESSIONS_IPC_CHANNELS.listPage:
      return emptySharedAgentSessionsListPageResult();
    case SHARED_AGENT_SESSIONS_IPC_CHANNELS.listGroups:
      return emptySharedAgentSessionsListGroupsResult();
    case SHARED_AGENT_SESSIONS_IPC_CHANNELS.detail:
      return null;
    case SHARED_AGENT_SESSIONS_IPC_CHANNELS.usage:
      return emptySharedAgentSessionsUsageSummary();
    case SHARED_AGENT_SESSIONS_IPC_CHANNELS.analytics:
      return emptySharedAgentSessionsAnalytics();
    case SHARED_AGENT_SESSIONS_IPC_CHANNELS.pageData:
      return emptySharedAgentSessionsPageDataResponse();
    case SHARED_AGENT_SESSIONS_IPC_CHANNELS.events:
      return null;
    case SHARED_AGENT_SESSIONS_IPC_CHANNELS.invocationTree:
      return null;
    case SHARED_AGENT_SESSIONS_IPC_CHANNELS.cancelRead:
      return { requested: false } satisfies SharedAgentSessionsCancelReadResult;
    default: {
      const unmapped: never = channel;
      throw new Error(
        `Unmapped shared agent-sessions IPC channel: ${String(unmapped)}`
      );
    }
  }
}

function resolveDisabledSharedBranchesIpcResponse(
  channel: SharedBranchesIpcChannel,
  request: unknown
): unknown {
  switch (channel) {
    case SHARED_BRANCHES_IPC_CHANNELS.list: {
      const query = coerceSharedBranchesQuery(request);
      return query.pageMode === BranchListPageMode.Server
        ? emptySharedBranchesServerPage(query)
        : emptySharedBranchesListResponse();
    }
    case SHARED_BRANCHES_IPC_CHANNELS.detail:
      return null;
    case SHARED_BRANCHES_IPC_CHANNELS.trace:
      return unavailableBranchTraceResult(
        [],
        BranchTraceUnavailableReason.Unknown
      );
    case SHARED_BRANCHES_IPC_CHANNELS.usage:
      return emptySharedBranchesUsageSummary();
    case SHARED_BRANCHES_IPC_CHANNELS.analytics:
      return emptySharedBranchesAnalytics();
    default: {
      const unmapped: never = channel;
      throw new Error(
        `Unmapped shared-branches IPC channel: ${String(unmapped)}`
      );
    }
  }
}

export type IpcHandleRegistrar = {
  handle(
    channel: string,
    listener: (event: unknown, ...args: unknown[]) => unknown
  ): void;
  removeHandler(channel: string): void;
};

export function installDisabledAgentDashboardDbIpcHandlers(
  ipc: IpcHandleRegistrar
): void {
  for (const channel of DESIGN_SYSTEM_DB_IPC_CHANNELS) {
    ipc.removeHandler(channel);
    ipc.handle(channel, (_event, ...args) =>
      resolveDisabledAgentDashboardDbIpcResponse(channel, args)
    );
  }
  for (const channel of SHARED_AGENT_SESSIONS_IPC_CHANNEL_LIST) {
    ipc.removeHandler(channel);
    ipc.handle(channel, () =>
      resolveDisabledSharedAgentSessionsIpcResponse(channel)
    );
  }
  for (const channel of SHARED_BRANCHES_IPC_CHANNEL_LIST) {
    ipc.removeHandler(channel);
    ipc.handle(channel, (_event, request) =>
      resolveDisabledSharedBranchesIpcResponse(channel, request)
    );
  }
}

const EMPTY_TIME_SERIES = { series: [], points: [] };

function emptyInsightsResponse(section: unknown): unknown {
  if (section === "utilization") {
    return {
      kpis: [],
      charts: {
        eventActivity: EMPTY_TIME_SERIES,
        eventVolume: EMPTY_TIME_SERIES,
        eventsByType: [],
        sessionsByStatus: [],
        reviewQueue: [],
      },
    };
  }
  if (section === "agents") {
    return {
      kpis: [],
      charts: {
        modelUsageOverTime: EMPTY_TIME_SERIES,
        modelBreakdown: [],
        tokenDistribution: [],
        toolUsage: [],
        agentsByStatus: [],
        agentsByType: [],
        toolRunsOverTime: EMPTY_TIME_SERIES,
      },
    };
  }
  return {
    kpis: [],
    charts: {
      prTrend: EMPTY_TIME_SERIES,
      klocTrend: EMPTY_TIME_SERIES,
      locTrend: EMPTY_TIME_SERIES,
      prByRepo: [],
      meanTimeToMerge: [],
      prByState: [],
      branchLifespan: [],
      branchesWithoutPr: [],
    },
  };
}

function emptySessionPage(request: unknown): {
  sessions: [];
  total: number;
  limit: number;
  offset: number;
} {
  const pageRequest = isSessionPageRequest(request) ? request : {};
  return {
    sessions: [],
    total: 0,
    limit: pageRequest.limit ?? 25,
    offset: pageRequest.offset ?? 0,
  };
}

function emptyKanbanPages(
  statuses: unknown,
  limit: unknown
): Record<string, unknown> {
  if (!Array.isArray(statuses)) {
    return {};
  }
  return Object.fromEntries(
    statuses
      .filter((status): status is string => typeof status === "string")
      .map((status) => [
        status,
        {
          sessions: [],
          total: 0,
          limit: typeof limit === "number" ? limit : 25,
          offset: 0,
        },
      ])
  );
}

function isSessionPageRequest(value: unknown): value is SessionPageRequest {
  return typeof value === "object" && value !== null;
}
