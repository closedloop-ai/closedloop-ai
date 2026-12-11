import type {
  AgentComponentDetail,
  AgentComponentFrequency,
  AgentComponentListResponse,
  AgentComponentQueryFilters,
  ComponentModelTrendResponse,
  SkillLoadedResponse,
  SubagentFrequencyResponse,
} from "@repo/api/src/types/agent-component";
import type { AgentComponentVersionUsageResponse } from "@repo/api/src/types/agent-component-version-usage";
import type {
  BranchAnalytics,
  BranchListResponse,
  BranchPageDetail,
} from "@repo/api/src/types/branch";
import type { BranchUsageSummary } from "@repo/api/src/types/branch-usage";
import type {
  AgentComponentPageDataRequest,
  AgentComponentPageDataResult,
} from "@repo/api/src/utils/agent-component-page-data";
import { ipcRenderer } from "electron";
import {
  AGENT_COMPONENT_INSTALL_INSPECT_CHANNEL,
  AGENT_COMPONENT_INSTALL_WRITE_CHANNEL,
  type AgentComponentInstallInspectResult,
  type AgentComponentInstallRevision,
  type AgentComponentInstallWriteRequest,
  type AgentComponentInstallWriteResult,
} from "../shared/agent-component-install-contract.js";
import { AgentDashboardDbIpcChannel } from "../shared/agent-dashboard-db-ipc-channel.js";
import type {
  AgentHierarchyNode,
  AgentRow,
  AnalyticsData,
  DashboardCoreFeatures,
  DashboardListWindow,
  DashboardPlanSummary,
  DashboardPullRequestSummary,
  DashboardSkillSummary,
  DashboardSubAgentSummary,
  DashboardSummary,
  DashboardToolSummary,
  EventCountByType,
  EventRow,
  EventWithSession,
  KanbanPages,
  PrRecord,
  PrSessionGroup,
  PrStats,
  SessionPage,
  SessionPageRequest,
  SessionRow,
  SessionWithAgents,
  SkillInvocation,
  SkillWithInvocations,
  TokenAnalytics,
  WorkflowQueryData,
} from "../shared/agent-db-contract.js";
import {
  type DbGuardedChannel,
  rejectIfDbHostShuttingDown,
} from "../shared/db-host-shutdown-contract.js";
import { DesktopRendererEventChannel } from "../shared/desktop-renderer-event-channel.js";
import type {
  DiagnosticsData,
  DiagnosticsRequest,
} from "../shared/diagnostics-contract.js";
import {
  LOCAL_BRANCH_PRIORITY_WRITE_CHANNEL,
  type LocalPriorityWriteRequest,
  type LocalPriorityWriteResult,
} from "../shared/local-priority-write-contract.js";
import { rejectIfReadCancelled } from "../shared/read-cancellation-contract.js";
import { RendererLifecycleIpcChannel } from "../shared/renderer-lifecycle-ipc-channel.js";
import { SHARED_AGENT_COMPONENTS_IPC_CHANNELS } from "../shared/shared-agent-components-contract.js";
import {
  SHARED_BRANCHES_IPC_CHANNELS,
  type SharedBranchesDetailRequest,
  type SharedBranchesListRequest,
  type SharedBranchesQuery,
  type SharedBranchTraceResponse,
} from "../shared/shared-branches-contract.js";
import {
  THREAD_VIEWED_CHANNEL,
  type ThreadViewedResult,
} from "../shared/thread-viewership-contract.js";
import { exposeDesktopApi } from "./preload-common.js";
import { createSharedAgentSessionsPreloadApi } from "./preload-shared-agent-sessions-api.js";

type DbChangePayload = { sessionId?: string };
type RendererIdleScheduler = typeof globalThis & {
  requestIdleCallback?: (callback: () => void) => number;
  requestAnimationFrame?: (callback: () => void) => number;
};
type RendererInteractionTarget = typeof globalThis & {
  addEventListener?: (
    eventName: string,
    listener: () => void,
    options?: RendererInteractionListenerOptions
  ) => void;
};
type RendererInteractionListenerOptions = {
  capture?: boolean;
  passive?: boolean;
};

const dbChangeSubscribers = new Set<(payload: DbChangePayload) => void>();
let liveDbReady = false;
let liveDbInFlightCount = 0;
let rendererLiveDbIdleScheduled = false;
let rendererLiveDbIdleNotified = false;
let lastRendererInteractionReportedAt = 0;

ipcRenderer.on(DesktopRendererEventChannel.DbReady, () => {
  liveDbReady = true;
  notifyDbChangeSubscribers({});
});

ipcRenderer.on(
  DesktopRendererEventChannel.DbChanged,
  (_event: unknown, payload: DbChangePayload = {}) => {
    notifyDbChangeSubscribers(payload);
  }
);

const designSystemDashboardApi = {
  agentSessionsApi: createSharedAgentSessionsPreloadApi(invokeLiveDb),
  branchesApi: {
    list: (request?: SharedBranchesListRequest) =>
      invokeLiveDb<BranchListResponse>(
        SHARED_BRANCHES_IPC_CHANNELS.list,
        request
      ),
    detail: (request: string | SharedBranchesDetailRequest) =>
      invokeLiveDb<BranchPageDetail | null>(
        SHARED_BRANCHES_IPC_CHANNELS.detail,
        request
      ),
    trace: (id: string) =>
      invokeLiveDb<SharedBranchTraceResponse>(
        SHARED_BRANCHES_IPC_CHANNELS.trace,
        id
      ),
    usage: (request?: SharedBranchesQuery) =>
      invokeLiveDb<BranchUsageSummary>(
        SHARED_BRANCHES_IPC_CHANNELS.usage,
        request
      ),
    analytics: (request?: SharedBranchesQuery) =>
      invokeLiveDb<BranchAnalytics>(
        SHARED_BRANCHES_IPC_CHANNELS.analytics,
        request
      ),
    updatePriority: (request: LocalPriorityWriteRequest) =>
      invokeLiveDb<LocalPriorityWriteResult>(
        LOCAL_BRANCH_PRIORITY_WRITE_CHANNEL,
        request
      ),
  },
  db: {
    getSessions: () =>
      invokeLiveDb<SessionRow[]>(AgentDashboardDbIpcChannel.GetSessions),
    getSession: (id: string) =>
      invokeLiveDb<SessionRow | undefined>(
        AgentDashboardDbIpcChannel.GetSession,
        id
      ),
    getSessionDetails: (id: string) =>
      invokeLiveDb<SessionWithAgents | undefined>(
        AgentDashboardDbIpcChannel.GetSessionDetails,
        id
      ),
    markSessionViewed: (id: string) =>
      invokeLiveDb<ThreadViewedResult>(THREAD_VIEWED_CHANNEL, id),
    getAgents: (sessionId: string) =>
      invokeLiveDb<AgentRow[]>(AgentDashboardDbIpcChannel.GetAgents, sessionId),
    getEvents: (sessionId: string, agentId?: string) =>
      invokeLiveDb<EventRow[]>(
        AgentDashboardDbIpcChannel.GetEvents,
        sessionId,
        agentId
      ),
    getDashboardSummary: () =>
      invokeLiveDb<DashboardSummary>(
        AgentDashboardDbIpcChannel.GetDashboardSummary
      ),
    getInsights: (section: string, period: string, scope?: string) =>
      invokeLiveDb(
        AgentDashboardDbIpcChannel.GetInsights,
        section,
        period,
        scope
      ),
    getSessionsWithDetails: () =>
      invokeLiveDb<SessionWithAgents[]>(
        AgentDashboardDbIpcChannel.GetSessionsWithDetails
      ),
    getSessionsPage: (request?: SessionPageRequest) =>
      invokeLiveDb<SessionPage>(
        AgentDashboardDbIpcChannel.GetSessionsPage,
        request
      ),
    getKanbanPages: (statuses: string[], limit: number) =>
      invokeLiveDb<KanbanPages>(
        AgentDashboardDbIpcChannel.GetKanbanPages,
        statuses,
        limit
      ),
    getEventFeed: () =>
      invokeLiveDb<EventWithSession[]>(AgentDashboardDbIpcChannel.GetEventFeed),
    getEventsWithSession: (sessionId: string) =>
      invokeLiveDb<EventWithSession[]>(
        AgentDashboardDbIpcChannel.GetEventsWithSession,
        sessionId
      ),
    getEventCountByType: () =>
      invokeLiveDb<EventCountByType[]>(
        AgentDashboardDbIpcChannel.GetEventCountByType
      ),
    getTokenAnalytics: () =>
      invokeLiveDb<TokenAnalytics>(
        AgentDashboardDbIpcChannel.GetTokenAnalytics
      ),
    getAgentHierarchy: (sessionId: string) =>
      invokeLiveDb<AgentHierarchyNode[]>(
        AgentDashboardDbIpcChannel.GetAgentHierarchy,
        sessionId
      ),
    getAnalytics: (lookbackDays?: number | null) =>
      invokeLiveDb<AnalyticsData>(
        AgentDashboardDbIpcChannel.GetAnalytics,
        lookbackDays
      ),
    getWorkflowData: () =>
      invokeLiveDb<WorkflowQueryData>(
        AgentDashboardDbIpcChannel.GetWorkflowData
      ),
    getCoreFeatures: () =>
      invokeLiveDb<DashboardCoreFeatures>(
        AgentDashboardDbIpcChannel.GetCoreFeatures
      ),
    getSkills: () =>
      invokeLiveDb<DashboardSkillSummary[]>(
        AgentDashboardDbIpcChannel.GetSkills
      ),
    getTools: () =>
      invokeLiveDb<DashboardToolSummary[]>(AgentDashboardDbIpcChannel.GetTools),
    getSubAgents: () =>
      invokeLiveDb<DashboardSubAgentSummary[]>(
        AgentDashboardDbIpcChannel.GetSubagents
      ),
    getPlans: (opts?: DashboardListWindow) =>
      invokeLiveDb<DashboardPlanSummary[]>(
        AgentDashboardDbIpcChannel.GetPlans,
        opts
      ),
    getPullRequests: (opts?: DashboardListWindow) =>
      invokeLiveDb<DashboardPullRequestSummary[]>(
        AgentDashboardDbIpcChannel.GetPullRequests,
        opts
      ),

    getDiagnostics: (request?: DiagnosticsRequest) =>
      invokeLiveDb<DiagnosticsData>(
        AgentDashboardDbIpcChannel.GetDiagnostics,
        request
      ),

    getAllSkills: () =>
      invokeLiveDb<SkillWithInvocations[]>(
        AgentDashboardDbIpcChannel.GetAllSkills
      ),
    getSkillInvocations: (name: string) =>
      invokeLiveDb<SkillInvocation[]>(
        AgentDashboardDbIpcChannel.GetSkillInvocations,
        name
      ),

    getPrStats: () =>
      invokeLiveDb<PrStats>(AgentDashboardDbIpcChannel.GetPrStats),
    getPrSessions: (opts?: { limit?: number; offset?: number }) =>
      invokeLiveDb<PrSessionGroup[]>(
        AgentDashboardDbIpcChannel.GetPrSessions,
        opts
      ),
    getPrList: (opts?: {
      sessionId?: string;
      repo?: string;
      limit?: number;
      offset?: number;
    }) => invokeLiveDb<PrRecord[]>(AgentDashboardDbIpcChannel.GetPrList, opts),
    openPr: (id: string) =>
      invokeLiveDb<void>(AgentDashboardDbIpcChannel.OpenPr, id),

    getComponentModelTrend: (
      componentKind: string,
      componentKey: string,
      model?: string,
      days?: number,
      fingerprint?: string
    ) =>
      invokeLiveDb<ComponentModelTrendResponse>(
        AgentDashboardDbIpcChannel.GetComponentModelTrend,
        componentKind,
        componentKey,
        model,
        days,
        fingerprint
      ),
    getSubagentFrequency: (
      subagentKey: string,
      days?: number,
      fingerprint?: string
    ) =>
      invokeLiveDb<SubagentFrequencyResponse>(
        AgentDashboardDbIpcChannel.GetSubagentFrequency,
        subagentKey,
        days,
        fingerprint
      ),
    isSkillLoaded: (skillKey: string, fingerprint?: string) =>
      invokeLiveDb<SkillLoadedResponse>(
        AgentDashboardDbIpcChannel.IsSkillLoaded,
        skillKey,
        fingerprint
      ),

    listAgentComponents: (filters: AgentComponentQueryFilters) =>
      invokeLiveDb<AgentComponentListResponse>(
        SHARED_AGENT_COMPONENTS_IPC_CHANNELS.list,
        filters
      ),
    getAgentComponentDetail: (slug: string) =>
      invokeLiveDb<AgentComponentDetail | null>(
        SHARED_AGENT_COMPONENTS_IPC_CHANNELS.detail,
        slug
      ),
    inspectAgentComponentInstall: (revision: AgentComponentInstallRevision) =>
      invokeLiveDb<AgentComponentInstallInspectResult>(
        AGENT_COMPONENT_INSTALL_INSPECT_CHANNEL,
        revision
      ),
    installAgentComponentRevision: (
      request: AgentComponentInstallWriteRequest
    ) =>
      invokeLiveDb<AgentComponentInstallWriteResult>(
        AGENT_COMPONENT_INSTALL_WRITE_CHANNEL,
        request
      ),
    getAgentComponentFrequency: (slug: string, windowDays: number) =>
      invokeLiveDb<AgentComponentFrequency | null>(
        SHARED_AGENT_COMPONENTS_IPC_CHANNELS.frequency,
        slug,
        windowDays
      ),
    getAgentComponentsPageData: (request: AgentComponentPageDataRequest) =>
      invokeLiveDb<AgentComponentPageDataResult>(
        SHARED_AGENT_COMPONENTS_IPC_CHANNELS.pageData,
        request
      ),
    getAgentComponentVersionUsage: (
      slug: string,
      versionHashes: readonly string[]
    ) =>
      invokeLiveDb<AgentComponentVersionUsageResponse | null>(
        SHARED_AGENT_COMPONENTS_IPC_CHANNELS.versionUsage,
        slug,
        [...(versionHashes ?? [])]
      ),
  },
  onDbChanged: (callback: (payload: { sessionId?: string }) => void) => {
    dbChangeSubscribers.add(callback);
    return () => {
      dbChangeSubscribers.delete(callback);
    };
  },
};

exposeDesktopApi(designSystemDashboardApi);

function notifyDbChangeSubscribers(payload: DbChangePayload): void {
  for (const callback of dbChangeSubscribers) {
    callback(payload);
  }
}

function invokeLiveDb<TResult>(
  channel: DbGuardedChannel,
  ...args: unknown[]
): Promise<TResult> {
  liveDbInFlightCount += 1;
  const rawChannel: string = channel;
  return (ipcRenderer.invoke(rawChannel, ...args) as Promise<TResult>)
    .then(rejectIfDbHostShuttingDown)
    .then(rejectIfReadCancelled)
    .finally(() => {
      liveDbInFlightCount = Math.max(0, liveDbInFlightCount - 1);
      if (liveDbReady && liveDbInFlightCount === 0) {
        scheduleRendererLiveDbIdleNotification();
      }
    });
}

function scheduleRendererLiveDbIdleNotification(): void {
  if (
    liveDbInFlightCount > 0 ||
    rendererLiveDbIdleScheduled ||
    rendererLiveDbIdleNotified
  ) {
    return;
  }

  rendererLiveDbIdleScheduled = true;
  const scheduler = globalThis as RendererIdleScheduler;
  const notify = (): void => {
    rendererLiveDbIdleScheduled = false;
    if (rendererLiveDbIdleNotified) {
      return;
    }
    if (liveDbInFlightCount > 0) {
      scheduleRendererLiveDbIdleNotification();
      return;
    }
    rendererLiveDbIdleNotified = true;
    ipcRenderer.send(RendererLifecycleIpcChannel.RendererLiveDbIdle);
  };

  if (typeof scheduler.requestIdleCallback === "function") {
    scheduler.requestIdleCallback(notify);
    return;
  }

  if (typeof scheduler.requestAnimationFrame === "function") {
    scheduler.requestAnimationFrame(() => {
      scheduler.requestAnimationFrame?.(notify);
    });
    return;
  }

  queueMicrotask(notify);
}

function installRendererInteractionReporter(): void {
  const target = globalThis as RendererInteractionTarget;
  if (typeof target.addEventListener !== "function") {
    return;
  }

  const reportInteraction = (): void => {
    const now = Date.now();
    if (
      now - lastRendererInteractionReportedAt <
      RENDERER_INTERACTION_REPORT_THROTTLE_MS
    ) {
      return;
    }
    lastRendererInteractionReportedAt = now;
    ipcRenderer.send(RendererLifecycleIpcChannel.RendererUserInput);
  };

  for (const eventName of RENDERER_INTERACTION_EVENTS) {
    target.addEventListener(eventName, reportInteraction, {
      capture: true,
      passive: true,
    });
  }
}

const RENDERER_INTERACTION_EVENTS = [
  "keydown",
  "pointerdown",
  "scroll",
  "touchstart",
  "wheel",
] as const;
const RENDERER_INTERACTION_REPORT_THROTTLE_MS = 250;

installRendererInteractionReporter();
