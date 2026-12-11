import type { DesktopGatewayServer } from "../../server/server.js";
import type { ComputeTargetRegistrar } from "../cloud/compute-target-registrar.js";
import type { CostReconciliationService } from "../cost/cost-reconciliation-service.js";
import type { AgentDashboardDesignSystemRuntime } from "../dashboard/agent-dashboard-design-system-runtime.js";
import type { DesktopRealtimeHost } from "../realtime/desktop-realtime-host.js";
import type { DesktopOtelRuntime } from "../telemetry/app-otel-runtime.js";
import type { DesktopAppLifecycleTelemetry } from "../telemetry/app-otel-runtime-lifecycle.js";
import { shutdownDesktopOtelRuntime } from "../telemetry/app-otel-runtime-lifecycle.js";
import { Observability } from "../telemetry/observability.js";
import { processExceptionTelemetryBridge } from "../telemetry/process-exception-telemetry-bridge.js";
import { raceShutdownDeadline } from "../telemetry/shutdown-deadline.js";
import type { DesktopShutdownDiagnostics } from "../telemetry/telemetry-protocol.js";
import type { DesktopTray } from "../tray.js";
import type { DesktopUpdateLifecycleReporter } from "../update/update-lifecycle-telemetry.js";
import type { DesktopWindow } from "../window.js";
import { runShutdownSequence, type ShutdownResult } from "./shutdown.js";
import {
  type QuiescibleSyncLaneService,
  quiesceDesktopSyncLanes,
} from "./sync-lane-quiesce.js";

export type DesktopApplicationShutdownDeps = {
  getAgentDashboardRuntime: () => AgentDashboardDesignSystemRuntime | null;
  releaseSignIn: () => Promise<void>;
  disposeAuthSessionLaneRecovery: () => void;
  stopAgentCapture: () => Promise<void>;
  costReconciliation: CostReconciliationService;
  transcriptSync: QuiescibleSyncLaneService | null;
  appLifecycleTelemetry: DesktopAppLifecycleTelemetry;
  appOtelRuntime: DesktopOtelRuntime;
  updateTelemetry: DesktopUpdateLifecycleReporter;
  getUpdateRestartTargetVersion: () => string | undefined;
  unregisterDisabledAgentDashboardDbIpcHandlers: () => void;
  getUpdateCheckTimer: () => NodeJS.Timeout | null;
  clearUpdateCheckTimer: () => void;
  cloudRegistration: Pick<ComputeTargetRegistrar, "stop">;
  realtimeHost: Pick<DesktopRealtimeHost, "dispose">;
  server: DesktopGatewayServer;
  desktopWindow: DesktopWindow;
  tray: DesktopTray;
  isApplyingUpdate: () => boolean;
  log: (message: string) => void;
  logWarning: (tag: string, message: string) => void;
};

export function reportDesktopShutdownFailure(
  input: Omit<DesktopShutdownDiagnostics, "duringUpdate">,
  isApplyingUpdate: boolean
): void {
  Observability.desktopShutdownFailed({
    ...input,
    duringUpdate: isApplyingUpdate,
  });
}

export async function runDesktopApplicationShutdown(
  deps: DesktopApplicationShutdownDeps
): Promise<ShutdownResult> {
  deps.getAgentDashboardRuntime()?.beginClosing();
  await raceShutdownDeadline(deps.releaseSignIn(), SIGN_IN_RELEASE_BUDGET_MS);
  deps.disposeAuthSessionLaneRecovery();
  deps.realtimeHost.dispose();
  await deps.stopAgentCapture();
  deps.costReconciliation.stop();
  const unquiescedLanes = await quiesceDesktopSyncLanes(deps.transcriptSync);
  await deps.getAgentDashboardRuntime()?.close();
  deps.updateTelemetry.flushPendingTerminalRecord();
  const restartTargetVersion = deps.getUpdateRestartTargetVersion();
  if (restartTargetVersion !== undefined) {
    deps.updateTelemetry.installStarted(restartTargetVersion);
    deps.updateTelemetry.restartInitiated(restartTargetVersion);
  }
  deps.appLifecycleTelemetry.stop();
  deps.appLifecycleTelemetry.emitShutdown();
  await shutdownDesktopOtelRuntime({
    runtime: deps.appOtelRuntime,
    logWarning: deps.logWarning,
  });
  processExceptionTelemetryBridge.clearRuntime();
  deps.unregisterDisabledAgentDashboardDbIpcHandlers();
  return runShutdownSequence({
    observability: Observability,
    updateCheckTimer: deps.getUpdateCheckTimer(),
    clearUpdateCheckTimer: () => deps.clearUpdateCheckTimer(),
    cloudRegistration: deps.cloudRegistration,
    agentMonitor: { stop: () => deps.stopAgentCapture() },
    server: deps.server,
    desktopWindow: deps.desktopWindow,
    tray: deps.tray,
    log: deps.log,
    priorIncompletePhases: unquiescedLanes,
    reportFailure: (failure) =>
      reportDesktopShutdownFailure(
        { trigger: "shutdown-sequence", ...failure },
        deps.isApplyingUpdate()
      ),
  });
}

export const SIGN_IN_RELEASE_BUDGET_MS = 1000;
