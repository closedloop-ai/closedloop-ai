import { BranchListPageMode } from "@repo/api/src/types/branch-list-contract";
import { type IpcMainInvokeEvent, ipcMain } from "electron";
import { runWithReadCancellationToken } from "../../shared/db-host-read-cancellation.js";
import { readCancellationTokenOf } from "../../shared/read-cancellation-contract.js";
import {
  SHARED_AGENT_SESSIONS_IPC_CHANNELS,
  type SharedAgentSessionsCancelReadResult,
} from "../../shared/shared-agent-sessions-contract.js";
import { SHARED_BRANCHES_IPC_CHANNELS } from "../../shared/shared-branches-contract.js";
import { getSharedBranchAnalytics } from "../branch/branch-analytics-read.js";
import { getSharedBranchTrace } from "../branch/shared-branch-trace.js";
import {
  getSharedBranchDetail,
  getSharedBranches,
  getSharedBranchesServerPage,
  getSharedBranchUsage,
} from "../branch/shared-branches-api.js";
import { parseBranchListSnapshot } from "../database/branch-list-snapshot-read.js";
import { ensureOrgDirectory } from "../session/org-directory-cache.js";
import { getSharedAgentSessionDetail } from "../session/shared-agent-session-detail-read.js";
import { getSharedAgentSessionEventsPage } from "../session/shared-agent-session-events-page-read.js";
import { getSharedAgentSessionInvocationTree } from "../session/shared-agent-session-invocation-tree-read.js";
import {
  getSharedAgentSessionAnalytics,
  getSharedAgentSessionUsage,
} from "../session/shared-agent-sessions-api.js";
import { getSharedAgentSessionsListGroups } from "../session/shared-agent-sessions-groups.js";
import { getSharedAgentSessionsPageData } from "../session/shared-agent-sessions-page-data.js";
import { DesktopIpcOperation } from "../telemetry/app-otel-runtime-ipc.js";
import {
  coerceSharedAgentSessionsListRequest,
  coerceSharedAgentSessionsQuery,
  coerceSharedBranchAnalyticsQuery,
  coerceSharedBranchDetailRequest,
  coerceSharedBranchesQuery,
  coerceSharedQuery,
  toBranchSyncSource,
} from "./agent-dashboard-ipc-coercion.js";
import {
  DB_HOST_EXIT_REDRIVE_READ,
  type WithDb,
} from "./agent-dashboard-ipc-handler-wrappers.js";
import { instrumentIpcPerf } from "./agent-dashboard-ipc-perf.js";
import type {
  AgentDashboardDesignSystemRuntimeOptions,
  InvokeStoreOp,
} from "./agent-dashboard-runtime-options.js";
import { resolveIngestStateDir } from "./agent-dashboard-runtime-paths.js";
import {
  readSharedAgentSessionsListGroups,
  readSharedAgentSessionsListPage,
} from "./agent-dashboard-session-list-page.js";
import { readAgentDashboardSessionList } from "./agent-dashboard-session-list-projection.js";
import { resolveLocalTranscriptSummaries } from "./local-transcript-detail-gate.js";
import { buildSharedAgentSessionsListOptions } from "./rebuild-sync-compute-target.js";

export function registerSharedSessionAndBranchIpcHandlers(deps: {
  withDb: WithDb;
  options: AgentDashboardDesignSystemRuntimeOptions;
  invokeStoreOp: InvokeStoreOp;
  cancelDbHostRead: (token: string) => void;
}): void {
  const { withDb, options, invokeStoreOp, cancelDbHostRead } = deps;
  const onSessionCountError = (error: unknown): void =>
    options.log?.(
      "agent-dashboard",
      `ipc perf session_count query failed: ${
        error instanceof Error ? error.message : String(error)
      }`
    );
  const ipcPerfOptions = { onSessionCountError };
  const orgDirectoryFetchOptions =
    options.getAccountAdmission && options.getAccessToken
      ? {
          getApiOrigin: () => options.getApiOrigin?.(),
          getAccountAdmission: options.getAccountAdmission,
          getAccessToken: options.getAccessToken,
          isAuthoritativelySignedOut: options.isDesktopSessionSignedOut,
        }
      : {
          getApiOrigin: () => options.getApiOrigin?.(),
          getApiKey: () => options.getApiKey?.(),
        };
  ipcMain.handle(
    SHARED_AGENT_SESSIONS_IPC_CHANNELS.list,
    withDb(
      instrumentIpcPerf(
        DesktopIpcOperation.List,
        options.emitIpcPerf,
        async (agentDatabase, request: unknown) => {
          await ensureOrgDirectory(orgDirectoryFetchOptions);
          return readAgentDashboardSessionList(
            agentDatabase,
            options,
            coerceSharedAgentSessionsListRequest(request)
          );
        },
        ipcPerfOptions
      )
    )
  );
  ipcMain.handle(
    SHARED_AGENT_SESSIONS_IPC_CHANNELS.listPage,
    withDb(
      instrumentIpcPerf(
        DesktopIpcOperation.List,
        options.emitIpcPerf,
        async (agentDatabase, request: unknown) => {
          await ensureOrgDirectory(orgDirectoryFetchOptions);
          return readSharedAgentSessionsListPage(request, (listRequest) =>
            readAgentDashboardSessionList(agentDatabase, options, listRequest)
          );
        },
        ipcPerfOptions
      )
    )
  );
  ipcMain.handle(
    SHARED_AGENT_SESSIONS_IPC_CHANNELS.listGroups,
    withDb(
      instrumentIpcPerf(
        DesktopIpcOperation.List,
        options.emitIpcPerf,
        async (agentDatabase, request: unknown) => {
          await ensureOrgDirectory(orgDirectoryFetchOptions);
          return readSharedAgentSessionsListGroups(
            request,
            (listRequest, grouping, limit) =>
              getSharedAgentSessionsListGroups(
                agentDatabase.syncSource,
                listRequest,
                grouping,
                limit
              )
          );
        },
        ipcPerfOptions
      )
    )
  );
  ipcMain.handle(
    SHARED_AGENT_SESSIONS_IPC_CHANNELS.detail,
    withDb(
      instrumentIpcPerf(
        DesktopIpcOperation.Detail,
        options.emitIpcPerf,
        (agentDatabase, id: unknown) =>
          getSharedAgentSessionDetail(agentDatabase.syncSource, id, {
            ...buildSharedAgentSessionsListOptions(agentDatabase, options),
            resolveLocalTranscripts: (externalSessionId) =>
              resolveLocalTranscriptSummaries(
                agentDatabase.transcriptSync,
                externalSessionId,
                resolveIngestStateDir(options.userDataPath)
              ),
          }),
        ipcPerfOptions
      )
    )
  );
  ipcMain.handle(
    SHARED_AGENT_SESSIONS_IPC_CHANNELS.usage,
    withDb(
      instrumentIpcPerf(
        DesktopIpcOperation.Usage,
        options.emitIpcPerf,
        (agentDatabase, request: unknown) =>
          runWithReadCancellationToken(
            readCancellationTokenOf(request),
            async () => {
              await ensureOrgDirectory(orgDirectoryFetchOptions);
              return getSharedAgentSessionUsage(
                agentDatabase.syncSource,
                coerceSharedAgentSessionsQuery(request)
              );
            }
          ),
        ipcPerfOptions
      ),
      DB_HOST_EXIT_REDRIVE_READ
    )
  );
  ipcMain.handle(
    SHARED_AGENT_SESSIONS_IPC_CHANNELS.analytics,
    withDb((agentDatabase, request: unknown) =>
      runWithReadCancellationToken(readCancellationTokenOf(request), () =>
        getSharedAgentSessionAnalytics(
          agentDatabase.syncSource,
          coerceSharedAgentSessionsListRequest(request)
        )
      )
    )
  );
  ipcMain.handle(
    SHARED_AGENT_SESSIONS_IPC_CHANNELS.cancelRead,
    (event: IpcMainInvokeEvent, request: unknown) => {
      if (!options.isTrustedSender(event.sender)) {
        throw new Error("untrusted sender");
      }
      const token = readCancellationTokenOf(request);
      if (!token) {
        return {
          requested: false,
        } satisfies SharedAgentSessionsCancelReadResult;
      }
      cancelDbHostRead(token);
      return { requested: true } satisfies SharedAgentSessionsCancelReadResult;
    }
  );
  ipcMain.handle(
    SHARED_AGENT_SESSIONS_IPC_CHANNELS.events,
    withDb((agentDatabase, request: unknown) =>
      getSharedAgentSessionEventsPage(
        agentDatabase.syncSource,
        coerceSharedQuery(request)
      )
    )
  );
  ipcMain.handle(
    SHARED_AGENT_SESSIONS_IPC_CHANNELS.invocationTree,
    withDb((agentDatabase, request: unknown) =>
      getSharedAgentSessionInvocationTree(
        agentDatabase.syncSource,
        coerceSharedQuery(request)
      )
    )
  );
  ipcMain.handle(
    SHARED_AGENT_SESSIONS_IPC_CHANNELS.pageData,
    withDb(
      instrumentIpcPerf(
        DesktopIpcOperation.PageData,
        options.emitIpcPerf,
        (agentDatabase, request: unknown) =>
          runWithReadCancellationToken(
            readCancellationTokenOf(request),
            async () => {
              await ensureOrgDirectory(orgDirectoryFetchOptions);
              const parsedRequest =
                coerceSharedAgentSessionsListRequest(request);
              return getSharedAgentSessionsPageData(
                agentDatabase.syncSource,
                parsedRequest,
                buildSharedAgentSessionsListOptions(agentDatabase, options),
                () =>
                  readAgentDashboardSessionList(
                    agentDatabase,
                    options,
                    parsedRequest
                  )
              );
            }
          ),
        ipcPerfOptions
      ),
      DB_HOST_EXIT_REDRIVE_READ
    )
  );

  ipcMain.handle(
    SHARED_BRANCHES_IPC_CHANNELS.list,
    withDb(async (agentDatabase, request: unknown) => {
      if (!isLocalBranchRead(request)) {
        await ensureOrgDirectory(orgDirectoryFetchOptions);
      }
      const query = coerceSharedBranchesQuery(request);
      if (query.pageMode === BranchListPageMode.Server) {
        return getSharedBranchesServerPage(
          toBranchSyncSource(agentDatabase),
          query,
          async (snapshotRequest) =>
            parseBranchListSnapshot(
              await invokeStoreOp("branches.listSnapshot", [snapshotRequest])
            )
        );
      }
      return getSharedBranches(toBranchSyncSource(agentDatabase), query);
    }, DB_HOST_EXIT_REDRIVE_READ)
  );
  ipcMain.handle(
    SHARED_BRANCHES_IPC_CHANNELS.detail,
    withDb((agentDatabase, value: unknown) => {
      const request = coerceSharedBranchDetailRequest(value);
      return getSharedBranchDetail(
        toBranchSyncSource(agentDatabase),
        request?.id ?? null,
        request ?? {}
      );
    })
  );
  ipcMain.handle(
    SHARED_BRANCHES_IPC_CHANNELS.trace,
    withDb((agentDatabase, id: unknown) =>
      getSharedBranchTrace(toBranchSyncSource(agentDatabase), id)
    )
  );
  ipcMain.handle(
    SHARED_BRANCHES_IPC_CHANNELS.usage,
    withDb((agentDatabase, request: unknown) =>
      getSharedBranchUsage(
        toBranchSyncSource(agentDatabase),
        coerceSharedBranchesQuery(request)
      )
    )
  );
  ipcMain.handle(
    SHARED_BRANCHES_IPC_CHANNELS.analytics,
    withDb(
      (agentDatabase, request: unknown) =>
        getSharedBranchAnalytics(
          toBranchSyncSource(agentDatabase),
          coerceSharedBranchAnalyticsQuery(request)
        ),
      DB_HOST_EXIT_REDRIVE_READ
    )
  );
}

function isLocalBranchRead(request: unknown): boolean {
  return (
    typeof request === "object" &&
    request !== null &&
    !Array.isArray(request) &&
    Object.hasOwn(request, "skipCloudHydration") &&
    Reflect.get(request, "skipCloudHydration") === true
  );
}
