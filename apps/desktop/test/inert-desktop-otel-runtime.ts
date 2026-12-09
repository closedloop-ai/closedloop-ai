import type {
  DesktopOtelRuntime,
  DesktopSyncBatchEventInput,
} from "../src/main/telemetry/app-otel-runtime.js";
import { RendererOtelExportFailureReason } from "../src/shared/renderer-otel-bridge-constants.js";

export type InertDesktopOtelRuntimeOptions = {
  onSyncBatch?: (input: DesktopSyncBatchEventInput) => void;
};

export function inertDesktopOtelRuntime(
  options: InertDesktopOtelRuntimeOptions = {}
): DesktopOtelRuntime {
  return {
    start: () => Promise.resolve(),
    emitAppLifecycleEvent: () => undefined,
    emitAppExceptionEvent: () => undefined,
    emitSanitizedAppExceptionEvent: () => undefined,
    emitIpcPerfEvent: () => undefined,
    emitSyncBatchEvent: (input) => options.onSyncBatch?.(input),
    emitImportHealthEvent: () => undefined,
    emitAuthFailureEvent: () => false,
    emitDeadEndEvent: () => true,
    emitGenAiRequestEvent: () => undefined,
    emitOnboardingEvent: () => undefined,
    emitOnboardingDiscardEvent: () => undefined,
    emitUpdateEvent: () => true,
    flush: () => Promise.resolve(),
    shutdown: () => Promise.resolve(),
    getBufferedRecords: () => [],
    resetBuffer: () => undefined,
    exportExternalRecords: () => ({
      ok: false as const,
      reason: RendererOtelExportFailureReason.Unavailable,
    }),
  };
}
