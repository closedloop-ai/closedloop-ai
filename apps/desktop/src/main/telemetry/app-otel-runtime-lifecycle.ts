import { TelemetryAttribute } from "@closedloop-ai/telemetry-contract/attributes";
import type { AgentMonitorRuntimeStatusKind } from "../../shared/agent-monitor-status.js";
import type { KeylessTelemetryTransportDiagnostics } from "./api-otlp-telemetry-transport.js";
import type { DesktopOtelRuntime } from "./app-otel-runtime.js";
import {
  type ProcessExceptionTelemetryBridge,
  processExceptionTelemetryBridge,
} from "./process-exception-telemetry-bridge.js";
import { raceShutdownDeadline } from "./shutdown-deadline.js";

export const DesktopAppLifecycleEvent = {
  Start: "start",
  Heartbeat: "heartbeat",
  Shutdown: "shutdown",
} as const;

export type DesktopAppLifecycleEvent =
  (typeof DesktopAppLifecycleEvent)[keyof typeof DesktopAppLifecycleEvent];

export const DesktopAppOperatingMode = {
  SinglePlayer: "single_player",
  Multiplayer: "multiplayer",
} as const;

export type DesktopAppOperatingMode =
  (typeof DesktopAppOperatingMode)[keyof typeof DesktopAppOperatingMode];

export type DesktopOtelRuntimeWarningLogger = (
  tag: "otel",
  message: string
) => void;

export const APP_LIFECYCLE_HEARTBEAT_INTERVAL_MS = 5 * 60 * 1000;

export type DesktopAppLifecycleTelemetry = {
  start: () => void;
  stop: () => void;
  emitShutdown: () => void;
};

export type DesktopAppLifecycleTimerHandle = {
  unref?: () => void;
};

export type CreateDesktopAppLifecycleTelemetryOptions = {
  runtime: DesktopOtelRuntime;
  getOperatingMode: () => DesktopAppOperatingMode;
  getOrganizationId?: () => string | undefined;
  getAgentMonitorRuntimeStatus?: () => AgentMonitorRuntimeStatusKind;
  getTelemetryExportCounts?: () => DesktopTelemetryExportCounts;
  heartbeatIntervalMs?: number;
  setIntervalFn?: (
    callback: () => void,
    intervalMs: number
  ) => DesktopAppLifecycleTimerHandle;
  clearIntervalFn?: (handle: DesktopAppLifecycleTimerHandle) => void;
  logWarning: DesktopOtelRuntimeWarningLogger;
};

export async function startDesktopOtelRuntimeForBoot({
  runtime,
  logWarning,
  exceptionBridge = processExceptionTelemetryBridge,
}: {
  runtime: DesktopOtelRuntime;
  logWarning: DesktopOtelRuntimeWarningLogger;
  exceptionBridge?: ProcessExceptionTelemetryBridge;
}): Promise<boolean> {
  try {
    await runtime.start();
  } catch (error) {
    logWarning("otel", formatDesktopOtelRuntimeWarning("bootstrap", error));
    return false;
  }
  exceptionBridge.markRuntimeStarted();
  return true;
}

export async function shutdownDesktopOtelRuntime({
  runtime,
  logWarning,
}: {
  runtime: DesktopOtelRuntime;
  logWarning: DesktopOtelRuntimeWarningLogger;
}): Promise<void> {
  try {
    await raceShutdownDeadline(runtime.shutdown());
  } catch (error) {
    logWarning("otel", formatDesktopOtelRuntimeWarning("shutdown", error));
  }
}

export function createDesktopAppLifecycleTelemetry({
  runtime,
  getOperatingMode,
  getOrganizationId,
  getAgentMonitorRuntimeStatus,
  getTelemetryExportCounts,
  heartbeatIntervalMs = APP_LIFECYCLE_HEARTBEAT_INTERVAL_MS,
  setIntervalFn = setDesktopAppLifecycleInterval,
  clearIntervalFn = clearDesktopAppLifecycleInterval,
  logWarning,
}: CreateDesktopAppLifecycleTelemetryOptions): DesktopAppLifecycleTelemetry {
  let started = false;
  let heartbeatTimer: DesktopAppLifecycleTimerHandle | null = null;
  let shutdownEmitted = false;

  return {
    start() {
      if (started) {
        return;
      }

      started = true;
      emitSafely(DesktopAppLifecycleEvent.Start);
      heartbeatTimer = setIntervalFn(() => {
        if (!heartbeatTimer) {
          return;
        }
        emitSafely(DesktopAppLifecycleEvent.Heartbeat);
      }, heartbeatIntervalMs);
      heartbeatTimer.unref?.();
    },
    stop() {
      if (!heartbeatTimer) {
        return;
      }
      clearIntervalFn(heartbeatTimer);
      heartbeatTimer = null;
    },
    emitShutdown() {
      if (shutdownEmitted) {
        return;
      }
      shutdownEmitted = true;
      emitSafely(DesktopAppLifecycleEvent.Shutdown);
    },
  };

  function emitSafely(event: DesktopAppLifecycleEvent): void {
    try {
      runtime.emitAppLifecycleEvent({
        event,
        operatingMode: getOperatingMode(),
        organizationId: getOrganizationId?.(),
        agentMonitorRuntimeStatus:
          event === DesktopAppLifecycleEvent.Heartbeat
            ? getAgentMonitorRuntimeStatus?.()
            : undefined,
        telemetryExportCounts:
          event === DesktopAppLifecycleEvent.Heartbeat
            ? getTelemetryExportCounts?.()
            : undefined,
      });
    } catch (error) {
      logWarning("otel", formatDesktopAppLifecycleWarning(event, error));
    }
  }
}

function setDesktopAppLifecycleInterval(
  callback: () => void,
  intervalMs: number
): DesktopAppLifecycleTimerHandle {
  return setInterval(callback, intervalMs);
}

function clearDesktopAppLifecycleInterval(
  handle: DesktopAppLifecycleTimerHandle
): void {
  clearInterval(handle as ReturnType<typeof setInterval>);
}

export function formatDesktopOtelRuntimeWarning(
  phase: "bootstrap" | "shutdown",
  _error: unknown
): string {
  if (phase === "bootstrap") {
    return "OpenTelemetry bootstrap failed; continuing Desktop boot.";
  }
  return "OpenTelemetry shutdown failed; continuing Desktop shutdown.";
}

function formatDesktopAppLifecycleWarning(
  event: DesktopAppLifecycleEvent,
  _error: unknown
): string {
  if (event === DesktopAppLifecycleEvent.Start) {
    return "OpenTelemetry app lifecycle start emit failed; continuing Desktop boot.";
  }
  if (event === DesktopAppLifecycleEvent.Heartbeat) {
    return "OpenTelemetry app lifecycle heartbeat emit failed; continuing Desktop runtime.";
  }
  return "OpenTelemetry app lifecycle shutdown emit failed; continuing Desktop shutdown.";
}

export type DesktopTelemetryExportCounts = Pick<
  KeylessTelemetryTransportDiagnostics,
  | "sent"
  | "droppedOversize"
  | "droppedNoSession"
  | "droppedRateLimited"
  | "droppedCollectorUnavailable"
  | "droppedInvalid"
>;

export function telemetryExportCountAttributes(
  counts: DesktopTelemetryExportCounts
): Record<string, number> {
  return {
    [TelemetryAttribute.AppTelemetryExportSentCount]: counts.sent,
    [TelemetryAttribute.AppTelemetryExportDroppedOversizeCount]:
      counts.droppedOversize,
    [TelemetryAttribute.AppTelemetryExportDroppedNoSessionCount]:
      counts.droppedNoSession,
    [TelemetryAttribute.AppTelemetryExportDroppedRateLimitedCount]:
      counts.droppedRateLimited,
    [TelemetryAttribute.AppTelemetryExportDroppedCollectorUnavailableCount]:
      counts.droppedCollectorUnavailable,
    [TelemetryAttribute.AppTelemetryExportDroppedInvalidCount]:
      counts.droppedInvalid,
  };
}
