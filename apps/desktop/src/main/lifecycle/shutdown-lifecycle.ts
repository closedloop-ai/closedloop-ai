import type { DesktopShutdownDiagnostics } from "../telemetry/telemetry-protocol.js";
import type { ShutdownResult } from "./shutdown.js";

export type BeforeQuitEvent = {
  preventDefault(): void;
};

export type ShutdownLifecycleApplication = {
  setQuitting(): void;
  shutdown(): Promise<ShutdownResult>;
  reportShutdownFailure(
    input: Omit<DesktopShutdownDiagnostics, "duringUpdate">
  ): void;
  isApplyingUpdate(): boolean;
  finishUpdateInstall(): void;
};

export type BeforeQuitHandlerDeps = {
  application: ShutdownLifecycleApplication;
  exit: (code: number) => void;
  logInfo: (message: string) => void;
  logError: (message: string) => void;
  now?: () => number;
  setTimeoutFn?: typeof setTimeout;
  clearTimeoutFn?: typeof clearTimeout;
  hardExitMs?: number;
};

export function createBeforeQuitHandler(deps: BeforeQuitHandlerDeps) {
  const now = deps.now ?? (() => Date.now());
  const setTimeoutFn = deps.setTimeoutFn ?? setTimeout;
  const clearTimeoutFn = deps.clearTimeoutFn ?? clearTimeout;
  const hardExitMs = deps.hardExitMs ?? 8000;
  let quitPromise: Promise<void> | null = null;
  let handingOffToUpdater = false;

  return (event: BeforeQuitEvent): void => {
    deps.logInfo("before-quit fired");

    if (handingOffToUpdater) {
      deps.logInfo("before-quit allowed; updater install in progress");
      return;
    }

    event.preventDefault();

    if (quitPromise) {
      deps.logInfo("before-quit ignored; shutdown already in progress");
      return;
    }

    deps.application.setQuitting();
    const shutdownStartedAt = now();

    const hardExit = setTimeoutFn(() => {
      deps.logError("hard-exit timeout reached; forcing app.exit(1)");
      deps.application.reportShutdownFailure({
        trigger: "outer-hard-exit",
        outerHardExit: true,
        elapsedMs: now() - shutdownStartedAt,
      });
      deps.exit(1);
    }, hardExitMs);
    unrefTimer(hardExit);

    quitPromise = deps.application
      .shutdown()
      .then((result) => {
        if (deps.application.isApplyingUpdate()) {
          handingOffToUpdater = true;
          try {
            deps.application.finishUpdateInstall();
            deps.logInfo(
              "shutdown complete; handed off to updater for install + relaunch"
            );
          } catch (err: unknown) {
            handingOffToUpdater = false;
            clearTimeoutFn(hardExit);
            const message = err instanceof Error ? err.message : String(err);
            deps.logError(`update install hand-off failed: ${message}`);
            deps.application.reportShutdownFailure({
              trigger: "update-install-failed",
              result: "failed",
              phase: "finishUpdateInstall",
              elapsedMs: now() - shutdownStartedAt,
              error: message,
            });
            deps.exit(1);
          }
          return;
        }
        clearTimeoutFn(hardExit);
        deps.exit(result === "clean" ? 0 : 1);
      })
      .catch((err: unknown) => {
        clearTimeoutFn(hardExit);
        const message = err instanceof Error ? err.message : String(err);
        deps.logError(`shutdown rejected: ${message}`);
        deps.application.reportShutdownFailure({
          trigger: "shutdown-rejected",
          result: "failed",
          phase: "desktopApplication.shutdown",
          elapsedMs: now() - shutdownStartedAt,
          error: message,
        });
        deps.exit(1);
      });
  };
}

function unrefTimer(timer: ReturnType<typeof setTimeout>): void {
  const maybeUnref = (timer as { unref?: () => void }).unref;
  if (typeof maybeUnref === "function") {
    maybeUnref.call(timer);
  }
}
