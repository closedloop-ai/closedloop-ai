import { delay, yieldToMainLoop } from "../util/main-loop-scheduling.js";
import { STARTUP_BACKGROUND_COLLECTOR_IMPORT_FAIL_OPEN_MS } from "./agent-dashboard-runtime-import-schedule.js";

export type StartupBackgroundSchedulerInput = {
  isClosed: () => boolean;
  log: (scope: string, message: string) => void;
  waitForRendererBackgroundSlot?: () => Promise<void>;
  whenInitialBackgroundWorkAllowed?: () => Promise<void>;
  whenInitialDashboardDataServed?: () => Promise<void>;
  onSessionProjectionReady?: () => void;
};

export type StartupBackgroundScheduler = {
  notifyCollectorImportSettled(): void;
  notifyCollectorImportTimedOut(): void;
  notifyCollectorImportRetriesExhausted(): void;
  notifySessionProjectionSettled(): void;
  isSessionProjectionSettled(): boolean;
  waitForBackgroundSlot(): Promise<void>;
  backgroundDelay(ms: number): Promise<void>;
  runAfterInitialBackgroundWorkAllowed(
    taskName: string,
    task: () => void | Promise<void>
  ): void;
};

export function createStartupBackgroundScheduler(
  input: StartupBackgroundSchedulerInput
): StartupBackgroundScheduler {
  let collectorImportSettled = false;
  let sessionProjectionSettled = false;
  let timedOutMaintenanceOwed = false;
  let sessionProjectionFailOpenTimer: ReturnType<typeof setTimeout> | null =
    null;
  const collectorImportSettledResolvers = new Set<() => void>();
  const notifyCollectorImportSettled = (): void => {
    if (collectorImportSettled) {
      return;
    }
    collectorImportSettled = true;
    for (const resolve of collectorImportSettledResolvers) {
      resolve();
    }
    collectorImportSettledResolvers.clear();
  };
  const whenCollectorImportSettled = (): Promise<void> => {
    if (collectorImportSettled) {
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      collectorImportSettledResolvers.add(resolve);
    });
  };
  const settleSessionProjection = (failedOpen: boolean): void => {
    if (sessionProjectionSettled || input.isClosed()) {
      return;
    }
    sessionProjectionSettled = true;
    if (sessionProjectionFailOpenTimer) {
      clearTimeout(sessionProjectionFailOpenTimer);
      sessionProjectionFailOpenTimer = null;
    }
    if (failedOpen) {
      input.log(
        "agent-dashboard",
        "session projection readiness failed open after its bounded wait; waking session and invocation sync"
      );
    }
    input.onSessionProjectionReady?.();
  };
  const notifySessionProjectionSettled = (): void => {
    notifyCollectorImportSettled();
    settleSessionProjection(false);
  };
  const notifyCollectorImportTimedOut = (): void => {
    timedOutMaintenanceOwed = true;
    notifyCollectorImportSettled();
  };
  const notifyCollectorImportRetriesExhausted = (): void => {
    if (!timedOutMaintenanceOwed) {
      notifySessionProjectionSettled();
    }
  };
  sessionProjectionFailOpenTimer = setTimeout(
    () => settleSessionProjection(true),
    STARTUP_BACKGROUND_COLLECTOR_IMPORT_FAIL_OPEN_MS
  );
  sessionProjectionFailOpenTimer.unref?.();
  const waitForCollectorImportSettledOrTimeout = async (): Promise<void> => {
    if (collectorImportSettled) {
      return;
    }
    let timer: ReturnType<typeof setTimeout> | null = null;
    const timeout = new Promise<void>((resolve) => {
      timer = setTimeout(
        resolve,
        STARTUP_BACKGROUND_COLLECTOR_IMPORT_FAIL_OPEN_MS
      );
      if (timer && typeof timer.unref === "function") {
        timer.unref();
      }
    });
    await Promise.race([whenCollectorImportSettled(), timeout]);
    if (timer) {
      clearTimeout(timer);
    }
  };
  const waitForBackgroundSlot = async (): Promise<void> => {
    if (input.waitForRendererBackgroundSlot) {
      await input.waitForRendererBackgroundSlot();
      return;
    }
    await yieldToMainLoop();
  };
  const backgroundDelay = async (ms: number): Promise<void> => {
    await delay(ms);
    await waitForBackgroundSlot();
  };
  let backgroundTaskTail: Promise<void> = Promise.resolve();
  const enqueueStartupBackgroundTask = (
    task: () => void | Promise<void>
  ): Promise<void> => {
    const previousTask = backgroundTaskTail.catch(() => undefined);
    const currentTask = previousTask.then(async () => {
      if (input.isClosed()) {
        return;
      }
      await waitForBackgroundSlot();
      if (input.isClosed()) {
        return;
      }
      await task();
    });
    backgroundTaskTail = currentTask.catch(() => undefined);
    return currentTask;
  };
  const waitForInitialBackgroundWorkAllowed = (): Promise<void> =>
    (
      input.whenInitialBackgroundWorkAllowed ??
      input.whenInitialDashboardDataServed ??
      (() => Promise.resolve())
    )();
  const runAfterInitialBackgroundWorkAllowed = (
    taskName: string,
    task: () => void | Promise<void>
  ): void => {
    waitForInitialBackgroundWorkAllowed()
      .then(() => waitForCollectorImportSettledOrTimeout())
      .then(() => enqueueStartupBackgroundTask(task))
      .catch((error: unknown) => {
        input.log(
          "agent-dashboard",
          `${taskName} failed: ${error instanceof Error ? error.message : String(error)}`
        );
      });
  };

  return {
    notifyCollectorImportSettled,
    notifyCollectorImportTimedOut,
    notifyCollectorImportRetriesExhausted,
    notifySessionProjectionSettled,
    isSessionProjectionSettled: () => sessionProjectionSettled,
    waitForBackgroundSlot,
    backgroundDelay,
    runAfterInitialBackgroundWorkAllowed,
  };
}
