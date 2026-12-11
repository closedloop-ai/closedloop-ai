import { app, ipcMain } from "electron";
import { withIpcProfiling } from "../profiling/ipc-profiling.js";
import { getIpcProfilingSink } from "../profiling/main-profiling-sinks.js";
import { startSessionMeshHookInstallation } from "../session-mesh/session-mesh-hook-installer.js";
import {
  type AgentCaptureCore,
  type AgentCaptureIpcRegistrar,
  createAgentCaptureCore,
} from "./agent-capture-core.js";
import {
  registerDesignSystemDbIpcHandlers,
  unregisterDesignSystemDbIpcHandlers,
} from "./agent-dashboard-db-ipc-registration.js";
import type { AgentDashboardDesignSystemRuntimeOptions } from "./agent-dashboard-runtime-options.js";

export type { AgentDashboardDesignSystemRuntimeOptions } from "./agent-dashboard-runtime-options.js";

export type { AgentDashboardMaintenanceProgress } from "./maintenance-progress-state.js";

export type AgentDashboardDesignSystemRuntime = AgentCaptureCore;

export async function createAgentDashboardDesignSystemRuntime(
  options: AgentDashboardDesignSystemRuntimeOptions
): Promise<AgentDashboardDesignSystemRuntime> {
  return await createAgentCaptureCore(options, {
    userDataPath: options.userDataPath ?? app.getPath("userData"),
    isPackaged: app.isPackaged,
    ipcRegistrar: createDesignSystemDbIpcRegistrar(options),
    reconcileSessionMeshHooks: () => startSessionMeshHookInstallation(true),
  });
}

function createDesignSystemDbIpcRegistrar(
  options: AgentDashboardDesignSystemRuntimeOptions
): AgentCaptureIpcRegistrar {
  return {
    register: ({ getAgentDatabase, invokeStoreOp, cancelRead }) => {
      const register = () =>
        registerDesignSystemDbIpcHandlers(
          getAgentDatabase,
          options,
          invokeStoreOp,
          cancelRead
        );
      const ipcSink = getIpcProfilingSink();
      if (ipcSink) {
        withIpcProfiling(ipcMain, ipcSink, register);
        return;
      }
      register();
    },
    unregister: unregisterDesignSystemDbIpcHandlers,
  };
}
