import { ipcMain } from "electron";
import { AgentDashboardDbIpcChannel } from "../../shared/agent-dashboard-db-ipc-channel.js";
import { parseBranchListSnapshot } from "../database/branch-list-snapshot-read.js";
import { coerceDbId } from "../database/ipc-validation.js";
import {
  coerceDashboardWindowRequest,
  coerceDiagnosticsRequest,
  coerceInsightsPeriod,
  coerceInsightsSection,
  coerceLookbackDays,
  coerceSessionPageRequest,
  toBranchSyncSource,
} from "./agent-dashboard-ipc-coercion.js";
import {
  DB_HOST_EXIT_REDRIVE_READ,
  type WithDb,
} from "./agent-dashboard-ipc-handler-wrappers.js";
import type { InvokeStoreOp } from "./agent-dashboard-runtime-options.js";
import {
  isDeliveryInsights,
  withLocalBranchCoverage,
} from "./local-insights-branch-coverage.js";

export function registerLocalDashboardReadIpcHandlers(deps: {
  withDb: WithDb;
  invokeStoreOp: InvokeStoreOp;
}): void {
  const { withDb, invokeStoreOp } = deps;
  ipcMain.handle(
    AgentDashboardDbIpcChannel.GetSessions,
    withDb((agentDatabase) => agentDatabase.sessions.getAll())
  );

  ipcMain.handle(
    AgentDashboardDbIpcChannel.GetSessionsPage,
    withDb((agentDatabase, request: unknown) =>
      agentDatabase.sessions.getPage(coerceSessionPageRequest(request))
    )
  );

  ipcMain.handle(
    AgentDashboardDbIpcChannel.GetKanbanPages,
    withDb((agentDatabase, statuses: unknown, limit: unknown) => {
      const safeStatuses = Array.isArray(statuses)
        ? statuses.filter((s): s is string => typeof s === "string")
        : [];
      const safeLimit =
        typeof limit === "number" && Number.isInteger(limit)
          ? Math.min(Math.max(limit, 1), 100)
          : 25;
      return agentDatabase.sessions.getKanbanPages(safeStatuses, safeLimit);
    })
  );

  ipcMain.handle(
    AgentDashboardDbIpcChannel.GetSession,
    withDb((agentDatabase, id: unknown) => {
      const sessionId = coerceDbId(id);
      if (sessionId === null) {
        return undefined;
      }
      return agentDatabase.sessions.getById(sessionId);
    })
  );

  ipcMain.handle(
    AgentDashboardDbIpcChannel.GetSessionDetails,
    withDb((agentDatabase, id: unknown) => {
      const sessionId = coerceDbId(id);
      if (sessionId === null) {
        return undefined;
      }
      return agentDatabase.sessions.getDetailsById(sessionId);
    })
  );

  ipcMain.handle(
    AgentDashboardDbIpcChannel.GetAgents,
    withDb((agentDatabase, sessionId: unknown) => {
      const id = coerceDbId(sessionId);
      if (id === null) {
        return [];
      }
      return agentDatabase.agents.getBySession(id);
    })
  );

  ipcMain.handle(
    AgentDashboardDbIpcChannel.GetEvents,
    withDb((agentDatabase, sessionId: unknown, agentId?: unknown) => {
      const sid = coerceDbId(sessionId);
      if (sid === null) {
        return [];
      }
      const aid = coerceDbId(agentId);
      if (aid !== null) {
        return agentDatabase.events.getBySessionAndAgent(sid, aid);
      }
      return agentDatabase.events.getBySession(sid);
    })
  );

  ipcMain.handle(
    AgentDashboardDbIpcChannel.GetDashboardSummary,
    withDb((agentDatabase) => agentDatabase.getSummary())
  );

  ipcMain.handle(
    AgentDashboardDbIpcChannel.GetSessionsWithDetails,
    withDb((agentDatabase) => agentDatabase.sessions.getAllWithDetails())
  );

  ipcMain.handle(
    AgentDashboardDbIpcChannel.GetEventFeed,
    withDb((agentDatabase) => agentDatabase.events.getAll())
  );

  ipcMain.handle(
    AgentDashboardDbIpcChannel.GetEventsWithSession,
    withDb((agentDatabase, sessionId: unknown) => {
      const id = coerceDbId(sessionId);
      if (id === null) {
        return [];
      }
      return agentDatabase.events.getWithSession(id);
    })
  );

  ipcMain.handle(
    AgentDashboardDbIpcChannel.GetEventCountByType,
    withDb((agentDatabase) => agentDatabase.events.getCountByType())
  );

  ipcMain.handle(
    AgentDashboardDbIpcChannel.GetTokenAnalytics,
    withDb((agentDatabase) => agentDatabase.dashboard.getTokenAnalytics())
  );

  ipcMain.handle(
    AgentDashboardDbIpcChannel.GetInsights,
    withDb(
      async (
        agentDatabase,
        section: unknown,
        period: unknown,
        _scope: unknown
      ) => {
        const parsedSection = coerceInsightsSection(section);
        const parsedPeriod = coerceInsightsPeriod(period);
        const insights = await agentDatabase.dashboard.getInsights(
          parsedSection,
          parsedPeriod
        );
        return isDeliveryInsights(insights)
          ? await withLocalBranchCoverage(
              insights,
              toBranchSyncSource(agentDatabase),
              parsedPeriod,
              async (snapshotRequest) =>
                parseBranchListSnapshot(
                  await invokeStoreOp("branches.listSnapshot", [
                    snapshotRequest,
                  ])
                )
            )
          : insights;
      },
      DB_HOST_EXIT_REDRIVE_READ
    )
  );

  ipcMain.handle(
    AgentDashboardDbIpcChannel.GetAgentHierarchy,
    withDb((agentDatabase, sessionId: unknown) => {
      const id = coerceDbId(sessionId);
      if (id === null) {
        return [];
      }
      return agentDatabase.agents.getBySessionWithChildren(id);
    })
  );

  ipcMain.handle(
    AgentDashboardDbIpcChannel.GetAnalytics,
    withDb((agentDatabase, lookbackDays: unknown) =>
      agentDatabase.dashboard.getAnalytics(
        undefined,
        coerceLookbackDays(lookbackDays)
      )
    )
  );

  ipcMain.handle(
    AgentDashboardDbIpcChannel.GetWorkflowData,
    withDb((agentDatabase) => agentDatabase.dashboard.getWorkflowData())
  );

  ipcMain.handle(
    AgentDashboardDbIpcChannel.GetCoreFeatures,
    withDb((agentDatabase) => agentDatabase.dashboard.getCoreFeatures())
  );

  ipcMain.handle(
    AgentDashboardDbIpcChannel.GetSkills,
    withDb((agentDatabase) => agentDatabase.dashboard.getSkills())
  );

  ipcMain.handle(
    AgentDashboardDbIpcChannel.GetTools,
    withDb((agentDatabase) => agentDatabase.dashboard.getTools())
  );

  ipcMain.handle(
    AgentDashboardDbIpcChannel.GetSubagents,
    withDb((agentDatabase) => agentDatabase.dashboard.getSubAgents())
  );

  ipcMain.handle(
    AgentDashboardDbIpcChannel.GetPlans,
    withDb((agentDatabase, opts: unknown) =>
      agentDatabase.dashboard.getPlans(coerceDashboardWindowRequest(opts))
    )
  );

  ipcMain.handle(
    AgentDashboardDbIpcChannel.GetPullRequests,
    withDb((agentDatabase, opts: unknown) =>
      agentDatabase.dashboard.getPullRequests(
        coerceDashboardWindowRequest(opts)
      )
    )
  );

  ipcMain.handle(
    AgentDashboardDbIpcChannel.GetDiagnostics,
    withDb((agentDatabase, request: unknown) =>
      agentDatabase.diagnostics.getData(coerceDiagnosticsRequest(request))
    )
  );
}
