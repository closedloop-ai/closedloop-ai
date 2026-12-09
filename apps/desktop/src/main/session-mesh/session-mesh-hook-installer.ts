import { app } from "electron";
import { resolveAgentMonitorHookPaths } from "../agent-monitor/agent-monitor-path.js";
import { gatewayLog } from "../logging/gateway-logger.js";
import { getOtlpReceiverState } from "../telemetry/otlp-receiver-state.js";
import {
  reconcileSessionMeshHooksOnBoot,
  SESSION_MESH_HOOKS_LOG_TAG,
} from "./session-mesh-hook-reconcile.js";

export function startSessionMeshHookInstallation(enabled: boolean): void {
  if (!enabled) {
    return;
  }
  syncSessionMeshHooksOnBoot().catch((error) => {
    gatewayLog.warn(
      SESSION_MESH_HOOKS_LOG_TAG,
      `Hook installation failed: ${String(error)}`
    );
  });
}

export async function syncSessionMeshHooksOnBoot(): Promise<void> {
  await reconcileSessionMeshHooksOnBoot({
    userDataPath: app.getPath("userData"),
    hooksDir: resolveAgentMonitorHookPaths().hooksDir,
    execPath: process.execPath,
    receiverState: getOtlpReceiverState(),
  });
}
