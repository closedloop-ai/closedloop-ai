export type AdmissionGate = () => Promise<void>;

export type HeavyOpGate = {
  runExclusive: <T>(task: () => Promise<T>) => Promise<T>;
};

export function createHeavyOpGate(opts?: {
  admit?: AdmissionGate;
}): HeavyOpGate {
  const admit = opts?.admit;
  let chain: Promise<unknown> = Promise.resolve();

  const gated = admit
    ? async <T>(task: () => Promise<T>): Promise<T> => {
        await admit();
        return await task();
      }
    : <T>(task: () => Promise<T>): Promise<T> => task();

  return {
    runExclusive<T>(task: () => Promise<T>): Promise<T> {
      const run = chain.then(
        () => gated(task),
        () => gated(task)
      );
      chain = run.then(
        () => undefined,
        () => undefined
      );
      return run;
    },
  };
}

export type BoundedLaneTiming = {
  admitMs: number;
  queueMs: number;
  reAdmitMs: number;
  execMs: number;
  queued: boolean;
  activeOnArrival: number;
  waitingOnArrival: number;
};

export type BoundedLaneObserver = (timing: BoundedLaneTiming) => void;

const UNMEASURED_CLOCK = (): number => 0;

export type BoundedOpLane = {
  runBounded: <T>(
    task: () => Promise<T>,
    observe?: BoundedLaneObserver,
    options?: { background?: boolean }
  ) => Promise<T>;
};

export function createBoundedOpLane(opts: {
  limit: number;
  admit?: AdmissionGate;
  now?: () => number;
}): BoundedOpLane {
  const requested = Math.floor(opts.limit);
  const limit = Number.isFinite(requested) ? Math.max(1, requested) : 1;
  const admit = opts.admit;
  const clock = opts.now ?? (() => performance.now());
  const measuredClock = guardLaneClock(clock);
  let active = 0;
  let backgroundActive = 0;
  const waiting: (() => void)[] = [];
  const waitingBackground: (() => void)[] = [];
  const backgroundLimit = limit > 1 ? limit - 1 : limit;

  function canAdmitBackground(): boolean {
    return active < limit && backgroundActive < backgroundLimit;
  }

  function acquire(background: boolean): Promise<boolean> {
    if (background) {
      if (canAdmitBackground()) {
        active += 1;
        backgroundActive += 1;
        return Promise.resolve(false);
      }
      return new Promise<boolean>((resolve) => {
        waitingBackground.push(() => {
          backgroundActive += 1;
          resolve(true);
        });
      });
    }
    if (active < limit) {
      active += 1;
      return Promise.resolve(false);
    }
    return new Promise<boolean>((resolve) => {
      waiting.push(() => resolve(true));
    });
  }

  function release(background: boolean): void {
    if (background) {
      backgroundActive -= 1;
    }
    const next = waiting.shift();
    if (next) {
      next();
      return;
    }
    if (backgroundActive < backgroundLimit) {
      const nextBackground = waitingBackground.shift();
      if (nextBackground) {
        nextBackground();
        return;
      }
    }
    active -= 1;
  }

  return {
    async runBounded<T>(
      task: () => Promise<T>,
      observe?: BoundedLaneObserver,
      options?: { background?: boolean }
    ): Promise<T> {
      const background = options?.background === true;
      const now = observe ? measuredClock : UNMEASURED_CLOCK;
      const activeOnArrival = active;
      const waitingOnArrival = waiting.length + waitingBackground.length;
      const arrivedAt = now();
      if (admit) {
        await admit();
      }
      const admittedAt = now();
      const queued = await acquire(background);
      const acquiredAt = now();
      let startedAt = acquiredAt;
      try {
        if (admit && queued) {
          await admit();
          startedAt = now();
        }
        return await task();
      } finally {
        release(background);
        if (observe) {
          reportLaneTiming(observe, {
            admitMs: admittedAt - arrivedAt,
            queueMs: acquiredAt - admittedAt,
            reAdmitMs: startedAt - acquiredAt,
            execMs: now() - startedAt,
            queued,
            activeOnArrival,
            waitingOnArrival,
          });
        }
      }
    },
  };
}

function reportLaneTiming(
  observe: BoundedLaneObserver,
  timing: BoundedLaneTiming
): void {
  if (!isCompleteLaneTiming(timing)) {
    return;
  }
  try {
    observe(timing);
  } catch {}
}

function guardLaneClock(now: () => number): () => number {
  return () => {
    try {
      const value = now();
      return Number.isFinite(value) ? value : Number.NaN;
    } catch {
      return Number.NaN;
    }
  };
}

function isCompleteLaneTiming(timing: BoundedLaneTiming): boolean {
  return (
    Number.isFinite(timing.admitMs) &&
    Number.isFinite(timing.queueMs) &&
    Number.isFinite(timing.reAdmitMs) &&
    Number.isFinite(timing.execMs)
  );
}
