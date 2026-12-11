import { ipcMain } from "electron";
import { SHARED_AGENT_SESSIONS_IPC_CHANNEL_LIST } from "../../shared/shared-agent-sessions-contract.js";
import { SHARED_BRANCHES_IPC_CHANNEL_LIST } from "../../shared/shared-branches-contract.js";
import { registerAgentComponentInstallIpcHandlers } from "../agent-component-install/install-ipc.js";
import type { DbHostAgentDatabase } from "../database/sqlite.js";
import { registerCatalogAndPackIpcHandlers } from "./agent-dashboard-catalog-pack-ipc.js";
import { registerComponentAnalyticsIpcHandlers } from "./agent-dashboard-component-analytics-ipc.js";
import { DESIGN_SYSTEM_DB_IPC_CHANNELS } from "./agent-dashboard-ipc-contract.js";
import { createDbIpcHandlerWrappers } from "./agent-dashboard-ipc-handler-wrappers.js";
import { registerLocalPriorityIpcHandlers } from "./agent-dashboard-local-priority-ipc.js";
import { registerLocalDashboardReadIpcHandlers } from "./agent-dashboard-local-read-ipc.js";
import type {
  AgentDashboardDesignSystemRuntimeOptions,
  InvokeStoreOp,
} from "./agent-dashboard-runtime-options.js";
import { registerSessionViewershipIpcHandlers } from "./agent-dashboard-session-viewership-ipc.js";
import { registerSharedSessionAndBranchIpcHandlers } from "./agent-dashboard-shared-read-ipc.js";

export function registerDesignSystemDbIpcHandlers(
  getAgentDatabase: () => Promise<DbHostAgentDatabase>,
  options: AgentDashboardDesignSystemRuntimeOptions,
  invokeStoreOp: InvokeStoreOp,
  cancelDbHostRead: (token: string) => void
): void {
  unregisterDesignSystemDbIpcHandlers();
  const { withDb, withPrisma } = createDbIpcHandlerWrappers({
    getAgentDatabase,
    options,
  });

  registerLocalDashboardReadIpcHandlers({ withDb, invokeStoreOp });
  registerCatalogAndPackIpcHandlers({
    withDb,
    withPrisma,
    invokeStoreOp,
  });
  registerSharedSessionAndBranchIpcHandlers({
    withDb,
    options,
    invokeStoreOp,
    cancelDbHostRead,
  });
  registerSessionViewershipIpcHandlers({ withDb, invokeStoreOp });
  registerLocalPriorityIpcHandlers({
    withDb,
    invokeStoreOp,
    getWindow: options.getWindow,
  });
  registerComponentAnalyticsIpcHandlers({
    withDb,
    withPrisma,
    options,
  });
  registerAgentComponentInstallIpcHandlers({
    withDb,
    invokeStoreOp,
    getWindow: options.getWindow,
    log: (message) => options.log?.("agent-dashboard", message),
  });
}

export function unregisterDesignSystemDbIpcHandlers(): void {
  for (const channel of DESIGN_SYSTEM_DB_IPC_CHANNELS) {
    ipcMain.removeHandler(channel);
  }
  for (const channel of SHARED_AGENT_SESSIONS_IPC_CHANNEL_LIST) {
    ipcMain.removeHandler(channel);
  }
  for (const channel of SHARED_BRANCHES_IPC_CHANNEL_LIST) {
    ipcMain.removeHandler(channel);
  }
}
