import { sanitizeExceptionTextField } from "../../shared/exception-sanitizer.js";
import { Observability } from "./observability.js";
import type {
  RendererHealthDiagnostics,
  RendererLoadFailureSource,
  TelemetryCategory,
} from "./telemetry-protocol.js";

export const RENDERER_UNRESPONSIVE_CATEGORY =
  "desktop.renderer.unresponsive" as const satisfies TelemetryCategory;
export const RENDERER_LOAD_FAILED_CATEGORY =
  "desktop.renderer.load_failed" as const satisfies TelemetryCategory;
export const RENDERER_RELOAD_BUDGET_EXHAUSTED_CATEGORY =
  "desktop.renderer.reload_budget_exhausted" as const satisfies TelemetryCategory;

type RendererHealthCategory =
  | typeof RENDERER_UNRESPONSIVE_CATEGORY
  | typeof RENDERER_LOAD_FAILED_CATEGORY
  | typeof RENDERER_RELOAD_BUDGET_EXHAUSTED_CATEGORY;

export const NET_ERROR_ABORTED = -3;

export const RENDERER_HEALTH_DEDUPE_WINDOW_MS = 60_000;

export const RENDERER_HEALTH_MAX_TRACKED_SIGNALS = 32;

const RENDERER_HEALTH_DETAIL_MAX_LENGTH = 256;

export type RendererHealthReporterContext = {
  getReloadsInWindow: () => number;
  isTearingDown: () => boolean;
  getRecoveredLoadUrl: () => string | null;
};

export type RendererHealthEventSource = {
  on(event: "unresponsive", listener: () => void): unknown;
  on(
    event: "did-fail-load",
    listener: (
      event: unknown,
      errorCode: number,
      errorDescription: string,
      validatedUrl: string,
      isMainFrame: boolean
    ) => void
  ): unknown;
  on(
    event: "preload-error",
    listener: (event: unknown, preloadPath: string, error: Error) => void
  ): unknown;
};

export type RendererHealthReporter = {
  installListeners: (webContents: RendererHealthEventSource) => void;
  reportReloadBudgetExhausted: (reloadsInWindow: number) => void;
  dispose: () => void;
};

export function createRendererHealthReporter(
  context: RendererHealthReporterContext
): RendererHealthReporter {
  const lastEmittedAtByKey = new Map<string, number>();

  return {
    installListeners(webContents) {
      webContents.on("unresponsive", () => {
        emit(RENDERER_UNRESPONSIVE_CATEGORY, {
          reloadsInWindow: context.getReloadsInWindow(),
        });
      });

      webContents.on(
        "did-fail-load",
        (_event, errorCode, errorDescription, validatedUrl, isMainFrame) => {
          if (
            !isMainFrame ||
            errorCode === NET_ERROR_ABORTED ||
            isRecoveredLoad(validatedUrl)
          ) {
            return;
          }
          reportLoadFailed({
            source: "did_fail_load",
            errorCode,
            detail: `${errorDescription} ${validatedUrl}`,
          });
        }
      );

      webContents.on("preload-error", (_event, preloadPath, error) => {
        reportLoadFailed({
          source: "preload_error",
          detail: `${error instanceof Error ? error.message : String(error)} ${preloadPath}`,
        });
      });
    },

    reportReloadBudgetExhausted(reloadsInWindow) {
      emit(RENDERER_RELOAD_BUDGET_EXHAUSTED_CATEGORY, { reloadsInWindow });
    },

    dispose() {
      lastEmittedAtByKey.clear();
    },
  };

  function isRecoveredLoad(validatedUrl: string): boolean {
    const recoveredUrl = context.getRecoveredLoadUrl();
    return recoveredUrl !== null && recoveredUrl === validatedUrl;
  }

  function reportLoadFailed(input: {
    source: RendererLoadFailureSource;
    errorCode?: number;
    detail: string;
  }): void {
    const detail = sanitizeExceptionTextField(
      input.detail,
      RENDERER_HEALTH_DETAIL_MAX_LENGTH
    );
    emit(RENDERER_LOAD_FAILED_CATEGORY, {
      reloadsInWindow: context.getReloadsInWindow(),
      source: input.source,
      ...(input.errorCode === undefined ? {} : { errorCode: input.errorCode }),
      ...(detail === undefined ? {} : { detail }),
    });
  }

  function emit(
    category: RendererHealthCategory,
    rendererHealth: RendererHealthDiagnostics
  ): void {
    if (context.isTearingDown()) {
      return;
    }
    if (!admitSignal(buildSignalKey(category, rendererHealth), Date.now())) {
      return;
    }
    Observability.getTelemetryEmitter().emit({
      severity: "error",
      category,
      message: describeRendererHealth(category, rendererHealth),
      trace: {},
      diagnostics: { rendererHealth },
    });
  }

  function admitSignal(key: string, now: number): boolean {
    for (const [trackedKey, emittedAt] of lastEmittedAtByKey) {
      if (now - emittedAt >= RENDERER_HEALTH_DEDUPE_WINDOW_MS) {
        lastEmittedAtByKey.delete(trackedKey);
      }
    }
    if (lastEmittedAtByKey.has(key)) {
      return false;
    }
    if (lastEmittedAtByKey.size >= RENDERER_HEALTH_MAX_TRACKED_SIGNALS) {
      const oldestKey = lastEmittedAtByKey.keys().next().value;
      if (oldestKey !== undefined) {
        lastEmittedAtByKey.delete(oldestKey);
      }
    }
    lastEmittedAtByKey.set(key, now);
    return true;
  }
}

function buildSignalKey(
  category: RendererHealthCategory,
  rendererHealth: RendererHealthDiagnostics
): string {
  return `${category}|${rendererHealth.source ?? ""}|${rendererHealth.errorCode ?? ""}`;
}

function describeRendererHealth(
  category: RendererHealthCategory,
  rendererHealth: RendererHealthDiagnostics
): string {
  switch (category) {
    case RENDERER_UNRESPONSIVE_CATEGORY:
      return `Renderer stopped responding (${rendererHealth.reloadsInWindow} reload(s) spent in window)`;
    case RENDERER_RELOAD_BUDGET_EXHAUSTED_CATEGORY:
      return `Renderer reload budget exhausted after ${rendererHealth.reloadsInWindow} reload(s); no further recovery will be attempted`;
    case RENDERER_LOAD_FAILED_CATEGORY:
      return `Renderer failed to load (source=${rendererHealth.source}, code=${rendererHealth.errorCode ?? "none"}, ${rendererHealth.reloadsInWindow} reload(s) spent in window)`;
    default: {
      const unmapped: never = category;
      return unmapped;
    }
  }
}
