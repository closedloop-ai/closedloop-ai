import {
  TelemetryAttribute,
  TelemetryServiceName,
} from "@closedloop-ai/telemetry-contract/attributes";
import {
  SpanKind,
  SpanStatusCode,
} from "@closedloop-ai/telemetry-contract/span";
import { metrics, trace } from "@opentelemetry/api";
import { logs } from "@opentelemetry/api-logs";
import type { DesktopTelemetryTransport } from "../src/main/telemetry/api-otlp-telemetry-transport.js";
import {
  createDesktopOtelRuntime,
  type DesktopActivityRootTimerHandle,
  type DesktopAppLifecycleEventInput,
  type DesktopOtelRuntime,
} from "../src/main/telemetry/app-otel-runtime.js";
import type { DesktopAppLifecycleEvent } from "../src/main/telemetry/app-otel-runtime-lifecycle.js";
import {
  type DesktopOtelBufferedRecord,
  DesktopOtelSignal,
  RendererOtelExportFailureReason,
  type RendererOtelGenericBridgeRecord,
} from "../src/shared/renderer-otel-bridge-constants.js";

export function createThrowingTransport(): DesktopTelemetryTransport {
  return {
    start() {},
    stop() {},
    flush() {
      return Promise.resolve();
    },
    export() {
      throw new Error("relay export failed");
    },
  };
}

export function rendererTraceRecord({
  name,
  parentSpanId,
  spanId,
  traceId,
}: {
  name: string;
  parentSpanId?: string;
  spanId: string;
  traceId: string;
}): IdentifiedRendererTraceRecord {
  return {
    signal: DesktopOtelSignal.Trace,
    traceId,
    spanId,
    ...(parentSpanId ? { parentSpanId } : {}),
    kind: SpanKind.Internal,
    status: { code: SpanStatusCode.Unset },
    name,
  };
}

export function createRejectingRuntime({
  startError,
  shutdownError,
}: {
  startError?: Error;
  shutdownError?: Error;
}): DesktopOtelRuntime {
  return {
    start() {
      if (startError) {
        return Promise.reject(startError);
      }
      return Promise.resolve();
    },
    emitAppLifecycleEvent() {},
    emitAppExceptionEvent() {},
    emitSanitizedAppExceptionEvent() {},
    emitIpcPerfEvent() {},
    emitSyncBatchEvent() {},
    emitImportHealthEvent() {},
    emitAuthFailureEvent() {
      return false;
    },
    emitDeadEndEvent() {
      return true;
    },
    emitOnboardingEvent() {},
    emitOnboardingDiscardEvent() {},
    emitGenAiRequestEvent() {},
    emitUpdateEvent() {
      return true;
    },
    flush() {
      return Promise.resolve();
    },
    shutdown() {
      if (shutdownError) {
        return Promise.reject(shutdownError);
      }
      return Promise.resolve();
    },
    getBufferedRecords() {
      return [];
    },
    resetBuffer() {},
    exportExternalRecords() {
      return {
        ok: false,
        reason: RendererOtelExportFailureReason.Unavailable,
      };
    },
  };
}

export function createRecordingRuntime(
  onEmit: (event: DesktopAppLifecycleEvent) => void,
  onShutdown: () => void = () => {}
): DesktopOtelRuntime {
  return {
    start() {
      return Promise.resolve();
    },
    emitAppLifecycleEvent(input) {
      onEmit(input.event);
    },
    emitAppExceptionEvent() {},
    emitSanitizedAppExceptionEvent() {},
    emitIpcPerfEvent() {},
    emitSyncBatchEvent() {},
    emitImportHealthEvent() {},
    emitAuthFailureEvent() {
      return false;
    },
    emitDeadEndEvent() {
      return true;
    },
    emitOnboardingEvent() {},
    emitOnboardingDiscardEvent() {},
    emitGenAiRequestEvent() {},
    emitUpdateEvent() {
      return true;
    },
    flush() {
      return Promise.resolve();
    },
    shutdown() {
      onShutdown();
      return Promise.resolve();
    },
    getBufferedRecords() {
      return [];
    },
    resetBuffer() {},
    exportExternalRecords() {
      return {
        ok: false,
        reason: RendererOtelExportFailureReason.Unavailable,
      };
    },
  };
}

export function collectAppLifecycleRecords(
  runtime: DesktopOtelRuntime,
  signal: DesktopOtelSignal = DesktopOtelSignal.Trace
): DesktopOtelBufferedRecord[] {
  return runtime
    .getBufferedRecords()
    .filter(
      (record) => record.signal === signal && record.name === "app.lifecycle"
    );
}

export function collectResourceAttributeMismatches(
  resourceAttributes: Record<string, unknown> | undefined
): string[] {
  if (!resourceAttributes) {
    return ["resource missing"];
  }

  const mismatches: string[] = [];
  if (
    resourceAttributes[TelemetryAttribute.ServiceName] !==
    TelemetryServiceName.Desktop
  ) {
    mismatches.push(TelemetryAttribute.ServiceName);
  }
  if (resourceAttributes[TelemetryAttribute.ServiceVersion] !== "1.2.3") {
    mismatches.push(TelemetryAttribute.ServiceVersion);
  }
  if (
    resourceAttributes[TelemetryAttribute.AppInstallationId] !==
    "install_0123456789abcdef"
  ) {
    mismatches.push(TelemetryAttribute.AppInstallationId);
  }
  if (
    resourceAttributes[TelemetryAttribute.DeviceId] !==
    "device_0123456789abcdef"
  ) {
    mismatches.push(TelemetryAttribute.DeviceId);
  }
  if (
    resourceAttributes[TelemetryAttribute.DeploymentEnvironmentName] !==
    "desktop-prod"
  ) {
    mismatches.push(TelemetryAttribute.DeploymentEnvironmentName);
  }
  if (resourceAttributes["telemetry.sdk.name"] !== "opentelemetry") {
    mismatches.push("telemetry.sdk.name");
  }
  return mismatches;
}

export function ipcInputAt(startTimeUnixMs: number) {
  return {
    operation: "list" as const,
    startTimeUnixMs,
    durationMs: 10,
    payloadBytes: 1,
    resultCount: 1,
    sessionCount: 1,
  };
}

export function createManualTimers() {
  const timers = new Map<DesktopActivityRootTimerHandle, () => void>();
  let lastDelayMs = 0;
  return {
    get lastDelayMs() {
      return lastDelayMs;
    },
    set(callback: () => void, delayMs: number): DesktopActivityRootTimerHandle {
      lastDelayMs = delayMs;
      const handle: DesktopActivityRootTimerHandle = {
        unref: () => undefined,
      };
      timers.set(handle, callback);
      return handle;
    },
    clear(handle: DesktopActivityRootTimerHandle) {
      timers.delete(handle);
    },
    fireLatest() {
      const latest = Array.from(timers).at(-1);
      if (latest) {
        const [handle, callback] = latest;
        timers.delete(handle);
        callback();
      }
    },
    activeCount() {
      return timers.size;
    },
  };
}

export type IdentifiedRendererTraceRecord = RendererOtelGenericBridgeRecord & {
  spanId: string;
  traceId: string;
};

export function createLifecycleInputRecordingRuntime(
  onEmit: (input: DesktopAppLifecycleEventInput) => void
): DesktopOtelRuntime {
  return {
    ...createRecordingRuntime(() => {}),
    emitAppLifecycleEvent: onEmit,
  };
}

export function createRealTestRuntime(
  options: Partial<Parameters<typeof createDesktopOtelRuntime>[0]> = {}
): DesktopOtelRuntime {
  return createDesktopOtelRuntime({
    appVersion: "0.0.0-test",
    bufferLimit: 100,
    env: {},
    getAppInstallationId: () => "install_test",
    getDeviceId: () => "device_0123456789abcdef",
    isPackaged: false,
    metricExportIntervalMs: 60_000,
    ...options,
  });
}

export function createTrackedRuntimeFactory(): {
  createTestRuntime: (
    options?: Parameters<typeof createRealTestRuntime>[0]
  ) => DesktopOtelRuntime;
  resetTrackedRuntime: () => Promise<void>;
} {
  let activeRuntime: DesktopOtelRuntime | null = null;
  return {
    createTestRuntime(options = {}) {
      activeRuntime = createRealTestRuntime(options);
      return activeRuntime;
    },
    async resetTrackedRuntime() {
      await activeRuntime?.shutdown();
      activeRuntime = null;
      trace.disable();
      metrics.disable();
      logs.disable();
    },
  };
}

export function manualHeartbeat() {
  const held: { callback: (() => void) | null } = { callback: null };
  return {
    setIntervalFn: (callback: () => void) => {
      held.callback = callback;
      return {};
    },
    tick: () => held.callback?.(),
  };
}
