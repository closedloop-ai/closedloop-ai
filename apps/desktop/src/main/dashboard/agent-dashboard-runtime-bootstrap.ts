import {
  AppBootFailureKind,
  AppBootFailureOutcome,
} from "@closedloop-ai/telemetry-contract/app-boot-failure-kind";
import { AppExceptionOrigin } from "@closedloop-ai/telemetry-contract/app-exception-origin";
import { READY_AGENT_MONITOR_RUNTIME_STATUS } from "../../shared/agent-monitor-status.js";
import {
  isStoreOpenTimeoutError,
  STORE_OPEN_RETRY_BACKOFF_MS,
} from "../../shared/transient-db-host-error.js";
import {
  buildAgentMonitorFailureStatus,
  buildMigrationFailureTelemetryError,
  classifyBootFailureKind,
} from "../lifecycle/migration-refusal.js";
import type { RendererReadinessGates } from "../lifecycle/renderer-readiness-gates.js";
import { gatewayLog } from "../logging/gateway-logger.js";
import type { SessionMeshHookSink } from "../session-mesh/session-mesh-hook-contract.js";
import type { GoldenModeConfig } from "../settings/golden-mode.js";
import type { DesktopOtelRuntime } from "../telemetry/app-otel-runtime.js";
import type { DesktopWindow } from "../window.js";
import {
  type AgentCaptureHostDeps,
  buildAgentCaptureHostOptions,
} from "./agent-capture-host-options.js";
import type { AgentDashboardDesignSystemRuntime } from "./agent-dashboard-design-system-runtime.js";
import type { AgentDashboardDesignSystemRuntimeOptions } from "./agent-dashboard-runtime-options.js";

export type AgentDashboardRuntimeBootstrapDeps = AgentCaptureHostDeps & {
  appOtelRuntime: DesktopOtelRuntime;
  notifyAgentMonitorFailure: (reason: string) => void;
  onSessionMeshHookEvent?: SessionMeshHookSink;
  onSessionMeshReady?: () => void;
  goldenMode: GoldenModeConfig | null;
  desktopWindow: DesktopWindow;
  rendererGates: RendererReadinessGates;
  notifySessionTerminal: (notice: {
    sessionId: string;
    status: string;
  }) => void;
  refreshTrayState: () => void;
  setAgentMonitorFailed: (reason: string) => void;
  registerDisabledAgentDashboardDbIpcHandlers: () => void;
  clearDisabledAgentDashboardDbIpcRegistered: () => void;
  configureOrgDirectoryPersistence: () => Promise<void>;
  isShuttingDown: () => boolean;
  sleepBeforeStoreOpenRetry?: (ms: number) => Promise<void>;
};

export type AgentDashboardRuntimeBootstrapResult =
  | { ok: true; runtime: AgentDashboardDesignSystemRuntime }
  | { ok: false };

export async function bootstrapAgentDashboardRuntime(
  deps: AgentDashboardRuntimeBootstrapDeps
): Promise<AgentDashboardRuntimeBootstrapResult> {
  let lastError: unknown;
  for (
    let attempt = 0;
    attempt < STORE_OPEN_RETRY_BACKOFF_MS.length + 1;
    attempt += 1
  ) {
    if (deps.isShuttingDown()) {
      return { ok: false };
    }
    try {
      const runtime = await openAgentDashboardRuntime(deps);
      if (deps.isShuttingDown()) {
        await closeAbandonedRuntime(runtime);
        return { ok: false };
      }
      deps.setAgentMonitorRuntimeStatus(READY_AGENT_MONITOR_RUNTIME_STATUS);
      if (attempt > 0) {
        reportRecoveredStoreOpenTimeout(deps, attempt);
      }
      return { ok: true, runtime };
    } catch (error) {
      lastError = error;
      if (!isStoreOpenTimeoutError(error)) {
        break;
      }
      const backoffMs = STORE_OPEN_RETRY_BACKOFF_MS.at(attempt);
      if (backoffMs === undefined) {
        break;
      }
      gatewayLog.warn(
        "agent-monitor",
        `store open exceeded its deadline (attempt ${attempt + 1} of ${STORE_OPEN_RETRY_BACKOFF_MS.length + 1}); retrying in ${backoffMs}ms`
      );
      await (deps.sleepBeforeStoreOpenRetry ?? sleep)(backoffMs);
    }
  }
  if (deps.isShuttingDown()) {
    return { ok: false };
  }
  reportRuntimeBootstrapFailure(deps, lastError);
  return { ok: false };
}

function reportRuntimeBootstrapFailure(
  deps: AgentDashboardRuntimeBootstrapDeps,
  error: unknown
): void {
  const reason = error instanceof Error ? error.message : String(error);
  gatewayLog.error(
    "agent-monitor",
    `failed to initialize Agent Monitor runtime: ${reason}`
  );
  const status = buildAgentMonitorFailureStatus(error);
  deps.setAgentMonitorRuntimeStatus(status);
  const userMessage = status.reason ?? "";
  deps.setAgentMonitorFailed(userMessage);
  deps.appOtelRuntime.emitAppExceptionEvent({
    error: buildMigrationFailureTelemetryError(error),
    origin: AppExceptionOrigin.Main,
    bootFailureKind: classifyBootFailureKind(error),
    bootFailureOutcome: AppBootFailureOutcome.Failed,
  });
  deps.notifyAgentMonitorFailure(userMessage);
  deps.refreshTrayState();
  deps.registerDisabledAgentDashboardDbIpcHandlers();
}

function buildRuntimeOptions(
  deps: AgentDashboardRuntimeBootstrapDeps
): AgentDashboardDesignSystemRuntimeOptions {
  return {
    ...buildAgentCaptureHostOptions(deps),
    onSessionMeshHookEvent: deps.onSessionMeshHookEvent,
    onSessionMeshReady: deps.onSessionMeshReady,
    golden: deps.goldenMode,
    getWindow: () => deps.desktopWindow.getWindow(),
    isTrustedSender: (sender) => deps.desktopWindow.isTrustedSender(sender),
    whenInitialDashboardDataServed: () =>
      deps.rendererGates.whenInitialDashboardDataServed(),
    whenInitialBackgroundWorkAllowed: () =>
      deps.rendererGates.whenInitialDashboardBackgroundWorkAllowed(),
    waitForRendererBackgroundSlot: () =>
      deps.rendererGates.waitForRendererBackgroundSlot(),
    hasRecentRendererRead: () => deps.rendererGates.hasRecentRendererRead(),
    onRendererDbRead: () => deps.rendererGates.notifyRendererDbRead(),
    onFirstDbIpcServed: () =>
      deps.rendererGates.notifyInitialDashboardDataServed(),
    onInitialCollectorImportComplete: () =>
      deps.rendererGates.notifyInitialCollectorImportComplete(),
    attributionEvidenceResendState: {
      readEnqueued: () =>
        deps.settingsStore.getAttributionEvidenceResendEnqueued(),
      markEnqueued: () =>
        deps.settingsStore.setAttributionEvidenceResendEnqueued(),
    },
    emitIpcPerf: (input) => deps.appOtelRuntime.emitIpcPerfEvent(input),
    onSessionTerminal: (notice) => deps.notifySessionTerminal(notice),
  };
}

async function openAgentDashboardRuntime(
  deps: AgentDashboardRuntimeBootstrapDeps
): Promise<AgentDashboardDesignSystemRuntime> {
  const { createAgentDashboardDesignSystemRuntime } = await import(
    "./agent-dashboard-design-system-runtime.js"
  );
  await deps.configureOrgDirectoryPersistence();
  deps.clearDisabledAgentDashboardDbIpcRegistered();
  return await createAgentDashboardDesignSystemRuntime(
    buildRuntimeOptions(deps)
  );
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

async function closeAbandonedRuntime(
  runtime: AgentDashboardDesignSystemRuntime
): Promise<void> {
  try {
    runtime.beginClosing();
    await runtime.close();
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    gatewayLog.warn(
      "agent-monitor",
      `failed to close the runtime abandoned at shutdown: ${reason}`
    );
  }
}

function reportRecoveredStoreOpenTimeout(
  deps: AgentDashboardRuntimeBootstrapDeps,
  attempt: number
): void {
  const attempts = STORE_OPEN_RETRY_BACKOFF_MS.length + 1;
  gatewayLog.warn(
    "agent-monitor",
    `store open recovered on attempt ${attempt + 1} of ${attempts}`
  );
  const recovered = new Error(
    `Agent Monitor runtime recovered from a store open deadline on attempt ${attempt + 1} of ${attempts}`
  );
  recovered.stack = undefined;
  deps.appOtelRuntime.emitAppExceptionEvent({
    error: recovered,
    origin: AppExceptionOrigin.Main,
    bootFailureKind: AppBootFailureKind.StoreOpenTimeout,
    bootFailureOutcome: AppBootFailureOutcome.Recovered,
  });
}
