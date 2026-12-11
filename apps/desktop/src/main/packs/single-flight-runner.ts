export type SingleFlightRunner = {
  run(): Promise<void>;
  stop(): void;
  isStopped(): boolean;
};

export function createSingleFlightRunner(deps: {
  execute: () => Promise<void>;
  onError?: (error: unknown) => void;
  onStop?: () => void;
}): SingleFlightRunner {
  const onError = deps.onError ?? (() => {});
  let inFlight: Promise<void> | null = null;
  let queuedRerun: { promise: Promise<void>; settle: () => void } | null = null;
  let stopped = false;

  const drain = (): Promise<void> => {
    return deps
      .execute()
      .catch((error: unknown) => {
        onError(error);
      })
      .finally(() => {
        inFlight = null;
        const rerun = queuedRerun;
        queuedRerun = null;
        if (!rerun) {
          return;
        }
        if (stopped) {
          rerun.settle();
          return;
        }
        inFlight = drain();
        inFlight.then(rerun.settle, rerun.settle);
      });
  };

  return {
    run(): Promise<void> {
      if (stopped) {
        return Promise.resolve();
      }
      if (inFlight) {
        if (!queuedRerun) {
          let settle: () => void = () => undefined;
          const promise = new Promise<void>((resolve) => {
            settle = resolve;
          });
          queuedRerun = { promise, settle };
        }
        return queuedRerun.promise;
      }
      inFlight = drain();
      return inFlight;
    },
    stop(): void {
      stopped = true;
      queuedRerun?.settle();
      queuedRerun = null;
      deps.onStop?.();
    },
    isStopped(): boolean {
      return stopped;
    },
  };
}
