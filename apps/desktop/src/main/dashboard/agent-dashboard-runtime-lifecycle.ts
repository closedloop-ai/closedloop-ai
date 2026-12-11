export type AgentDashboardRuntimeDbHostShutdown = {
  beginClosing: () => void;
  close: () => Promise<void>;
};

export type AgentDashboardRuntimeLifecycle = {
  isClosed: () => boolean;
  isCurrentStart: (candidate: Promise<void>) => boolean;
  ensureStarted: (begin: () => Promise<void>) => Promise<void>;
  beginStop: () => boolean;
  beginClosing: () => void;
  close: (teardown: () => Promise<void>) => Promise<void>;
};

export function createAgentDashboardRuntimeLifecycle(
  dbHost: AgentDashboardRuntimeDbHostShutdown
): AgentDashboardRuntimeLifecycle {
  let closed = false;
  let startPromise: Promise<void> | null = null;

  return {
    isClosed: () => closed,
    isCurrentStart: (candidate: Promise<void>) =>
      !closed && startPromise === candidate,
    ensureStarted: (begin: () => Promise<void>) => {
      if (closed) {
        return Promise.resolve();
      }
      if (!startPromise) {
        startPromise = begin();
      }
      return startPromise;
    },
    beginStop: () => {
      if (closed) {
        return false;
      }
      startPromise = null;
      return true;
    },
    beginClosing: () => {
      dbHost.beginClosing();
    },
    close: async (teardown: () => Promise<void>) => {
      if (closed) {
        return;
      }
      closed = true;
      startPromise = null;
      let teardownError: unknown;
      let teardownFailed = false;
      try {
        await teardown();
      } catch (error) {
        teardownFailed = true;
        teardownError = error;
      }
      try {
        await dbHost.close();
      } catch (drainError) {
        if (teardownFailed) {
          throw new AggregateError(
            [teardownError, drainError],
            `runtime teardown failed (${String(teardownError)}) and the db-host drain then failed (${String(drainError)})`
          );
        }
        throw drainError;
      }
      if (teardownFailed) {
        throw teardownError;
      }
    },
  };
}
