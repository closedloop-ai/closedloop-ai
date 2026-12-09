import { AppExceptionOrigin } from "@closedloop-ai/telemetry-contract/app-exception-origin";
import {
  type SanitizedDesktopExceptionAttributes,
  sanitizeDesktopException,
} from "../../shared/exception-sanitizer.js";
import type { DesktopOtelRuntime } from "./app-otel-runtime.js";

export type ProcessExceptionTelemetryBridge = {
  emitProcessException: (error: unknown) => void;
  emitPreInitException: (error: unknown) => void;
  emitMainException: (error: unknown) => void;
  flushTelemetry: () => Promise<void>;
  markRuntimeStarted: () => void;
  bindRuntime: (runtime: DesktopOtelRuntime) => void;
  clearRuntime: () => void;
};

export function createProcessExceptionTelemetryBridge(): ProcessExceptionTelemetryBridge {
  let runtime: DesktopOtelRuntime | null = null;
  const preInitExceptions: PreInitException[] = [];
  let preInitWindowOpen = true;

  return {
    emitProcessException(error) {
      if (preInitWindowOpen) {
        emitException(error, AppExceptionOrigin.PreInit);
        return;
      }
      emitException(error, AppExceptionOrigin.Main);
    },
    emitPreInitException(error) {
      emitException(error, AppExceptionOrigin.PreInit);
    },
    emitMainException(error) {
      emitException(error, AppExceptionOrigin.Main);
    },
    flushTelemetry() {
      return runtime?.flush() ?? Promise.resolve();
    },
    markRuntimeStarted() {
      preInitWindowOpen = false;
      drainPreInitExceptions();
    },
    bindRuntime(nextRuntime) {
      runtime = nextRuntime;
    },
    clearRuntime() {
      runtime = null;
    },
  };

  function emitException(error: unknown, origin: AppExceptionOrigin): void {
    if (preInitWindowOpen) {
      capturePreInitException(error, origin);
      return;
    }
    runtime?.emitAppExceptionEvent({ error, origin });
  }

  function capturePreInitException(
    error: unknown,
    origin: AppExceptionOrigin
  ): void {
    if (preInitExceptions.length >= MAX_PRE_INIT_EXCEPTIONS) {
      return;
    }
    try {
      preInitExceptions.push({
        attributes: sanitizeDesktopException({ error, origin }),
        capturedAtUnixMs: Date.now(),
      });
    } catch {}
  }

  function drainPreInitExceptions(): void {
    if (!runtime) {
      return;
    }
    const drained = preInitExceptions.splice(0, preInitExceptions.length);
    for (const captured of drained) {
      try {
        runtime.emitSanitizedAppExceptionEvent(
          captured.attributes,
          captured.capturedAtUnixMs
        );
      } catch {}
    }
  }
}

export const processExceptionTelemetryBridge =
  createProcessExceptionTelemetryBridge();

type PreInitException = {
  attributes: SanitizedDesktopExceptionAttributes;
  capturedAtUnixMs: number;
};

export const MAX_PRE_INIT_EXCEPTIONS = 8;
