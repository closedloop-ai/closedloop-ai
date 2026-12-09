import {
  UpdateEvent,
  UpdateFailureReason,
} from "@closedloop-ai/telemetry-contract/app";
import type { DesktopUpdateEventInput } from "../telemetry/app-otel-runtime-update.js";
import {
  classifyUpdateFailureReason,
  type PendingUpdateAttempt,
  resolveCurrentVersionAgeDays,
  resolveUpdateAttemptOutcome,
  type UpdateTelemetryState,
} from "./update-attempt-record.js";
import type { UpdateTelemetryStore } from "./update-telemetry-store.js";

export const UPDATE_RESTART_STABILITY_WINDOW_MS = 60_000;

export type UpdateTelemetryTimerHandle = { unref?: () => void };

export type DesktopUpdateLifecycleReporter = {
  checked: (latestVersion?: string) => void;
  checkFailed: (message: string) => void;
  available: (toVersion: string) => void;
  downloadStarted: (toVersion: string) => void;
  downloadSucceeded: (toVersion: string) => void;
  downloadFailed: (toVersion: string | undefined, message: string) => void;
  installBlocked: (toVersion: string | undefined) => void;
  installStarted: (toVersion: string | undefined) => void;
  restartInitiated: (toVersion: string | undefined) => void;
  onBoot: () => void;
  flushPendingTerminalRecord: () => void;
};

export type DesktopUpdateLifecycleReporterDeps = {
  getCurrentVersion: () => string;
  emit: (input: DesktopUpdateEventInput) => boolean;
  store: UpdateTelemetryStore;
  isTelemetryLive: () => boolean;
  now?: () => number;
  stabilityWindowMs?: number;
  setTimeoutFn?: (
    callback: () => void,
    delayMs: number
  ) => UpdateTelemetryTimerHandle;
  clearTimeoutFn?: (handle: UpdateTelemetryTimerHandle) => void;
};

export function createDesktopUpdateLifecycleReporter(
  deps: DesktopUpdateLifecycleReporterDeps
): DesktopUpdateLifecycleReporter {
  const now = deps.now ?? (() => Date.now());
  const stabilityWindowMs =
    deps.stabilityWindowMs ?? UPDATE_RESTART_STABILITY_WINDOW_MS;
  const setTimeoutFn = deps.setTimeoutFn ?? defaultSetTimeout;
  const clearTimeoutFn = deps.clearTimeoutFn ?? defaultClearTimeout;

  const reported = new Set<string>();
  let pendingOutcome: DesktopUpdateEventInput | null = null;
  let attemptBeforeIncrement: PendingUpdateAttempt | null = null;
  let stabilityTimer: UpdateTelemetryTimerHandle | null = null;

  return {
    checked(latestVersion) {
      const state = deps.store.read();
      emitOnce({
        event: UpdateEvent.Check,
        fromVersion: deps.getCurrentVersion(),
        ...(latestVersion !== undefined && latestVersion !== ""
          ? { toVersion: latestVersion }
          : {}),
        ...withVersionAge(state),
      });
    },
    checkFailed(message) {
      emitOnce({
        event: UpdateEvent.CheckFailed,
        fromVersion: deps.getCurrentVersion(),
        failureReason: classifyUpdateFailureReason(message),
      });
    },
    available(toVersion) {
      emitOnce({
        event: UpdateEvent.Available,
        fromVersion: deps.getCurrentVersion(),
        toVersion,
      });
    },
    downloadStarted(toVersion) {
      emitOnce({
        event: UpdateEvent.DownloadStarted,
        fromVersion: deps.getCurrentVersion(),
        toVersion,
      });
    },
    downloadSucceeded(toVersion) {
      emitOnce({
        event: UpdateEvent.DownloadSucceeded,
        fromVersion: deps.getCurrentVersion(),
        toVersion,
      });
    },
    downloadFailed(toVersion, message) {
      emitOnce({
        event: UpdateEvent.DownloadFailed,
        fromVersion: deps.getCurrentVersion(),
        ...(toVersion === undefined ? {} : { toVersion }),
        failureReason: classifyUpdateFailureReason(message),
      });
    },
    installBlocked(toVersion) {
      emitOnce({
        event: UpdateEvent.InstallBlocked,
        fromVersion: deps.getCurrentVersion(),
        ...(toVersion === undefined ? {} : { toVersion }),
        failureReason: UpdateFailureReason.Permission,
      });
    },
    installStarted(toVersion) {
      emitOnce({
        event: UpdateEvent.InstallStarted,
        fromVersion: deps.getCurrentVersion(),
        ...(toVersion === undefined ? {} : { toVersion }),
      });
    },
    restartInitiated(toVersion) {
      const fromVersion = deps.getCurrentVersion();
      if (toVersion !== undefined && toVersion !== fromVersion) {
        persistPendingAttempt({ fromVersion, toVersion, bootAttempts: 0 });
      }
      emitOnce({
        event: UpdateEvent.RestartInitiated,
        fromVersion,
        ...(toVersion === undefined ? {} : { toVersion }),
      });
    },
    onBoot() {
      const state = deps.store.read();
      const currentVersion = deps.getCurrentVersion();
      const stamped = stampInstalledVersion(state, currentVersion, now());
      if (!(state.pendingAttempt && deps.isTelemetryLive())) {
        deps.store.write(stamped);
        return;
      }
      attemptBeforeIncrement = state.pendingAttempt;
      const counted: PendingUpdateAttempt = {
        ...state.pendingAttempt,
        bootAttempts: state.pendingAttempt.bootAttempts + 1,
      };
      deps.store.write({ ...stamped, pendingAttempt: counted });
      pendingOutcome = resolveUpdateAttemptOutcome(counted, currentVersion);
      stabilityTimer = setTimeoutFn(() => {
        stabilityTimer = null;
        settlePendingOutcome();
      }, stabilityWindowMs);
      stabilityTimer.unref?.();
    },
    flushPendingTerminalRecord() {
      settlePendingOutcome();
    },
  };

  function emitOnce(input: DesktopUpdateEventInput): void {
    const key = `${input.event}:${input.toVersion ?? "none"}`;
    if (reported.has(key)) {
      return;
    }
    if (deps.emit(input)) {
      reported.add(key);
    }
  }

  function withVersionAge(state: UpdateTelemetryState): {
    currentVersionAgeDays?: number;
  } {
    const ageDays = resolveCurrentVersionAgeDays(
      state.installedVersionFirstSeenAtMs,
      now()
    );
    return ageDays === undefined ? {} : { currentVersionAgeDays: ageDays };
  }

  function persistPendingAttempt(attempt: PendingUpdateAttempt): void {
    deps.store.write({ ...deps.store.read(), pendingAttempt: attempt });
  }

  function settlePendingOutcome(): void {
    if (!pendingOutcome) {
      return;
    }
    const outcome = pendingOutcome;
    pendingOutcome = null;
    clearStabilityTimer();
    if (!deps.emit(outcome)) {
      if (attemptBeforeIncrement) {
        deps.store.write({
          ...deps.store.read(),
          pendingAttempt: attemptBeforeIncrement,
        });
        attemptBeforeIncrement = null;
      }
      return;
    }
    attemptBeforeIncrement = null;
    deps.store.write({ ...deps.store.read(), pendingAttempt: undefined });
  }

  function clearStabilityTimer(): void {
    if (stabilityTimer) {
      clearTimeoutFn(stabilityTimer);
      stabilityTimer = null;
    }
  }
}

function stampInstalledVersion(
  state: UpdateTelemetryState,
  currentVersion: string,
  nowMs: number
): UpdateTelemetryState {
  if (state.installedVersion === currentVersion) {
    return state;
  }
  return {
    ...state,
    installedVersion: currentVersion,
    installedVersionFirstSeenAtMs: nowMs,
  };
}

function defaultSetTimeout(
  callback: () => void,
  delayMs: number
): UpdateTelemetryTimerHandle {
  return setTimeout(callback, delayMs);
}

function defaultClearTimeout(handle: UpdateTelemetryTimerHandle): void {
  clearTimeout(handle as ReturnType<typeof setTimeout>);
}
