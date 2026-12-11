export const DEFAULT_COLD_READ_CONCURRENCY = 2;

export function resolveColdReadConcurrency(): number {
  const raw = Number(process.env.COLD_READ_MAX_CONCURRENCY);
  if (Number.isInteger(raw) && raw > 0) {
    return raw;
  }
  return DEFAULT_COLD_READ_CONCURRENCY;
}

export type ColdReadGate = {
  run: <T>(task: () => T | Promise<T>) => Promise<T>;
  readonly active: number;
};

/**
 * Create a counting-semaphore gate bounding concurrent cold reads.
 *
 * @param maxConcurrency permits to hand out at once (defaults to the resolved
 *   configured cap). Values < 1 are clamped to 1.
 */
export function createColdReadGate(
  maxConcurrency: number = resolveColdReadConcurrency()
): ColdReadGate {
  const max = Math.max(1, Math.floor(maxConcurrency));
  let active = 0;
  const waiters: Array<() => void> = [];

  const release = (): void => {
    active -= 1;
    const next = waiters.shift();
    if (next) {
      next();
    }
  };

  const acquire = (): Promise<void> => {
    if (active < max) {
      active += 1;
      return Promise.resolve();
    }
    return new Promise<void>((resolve) => {
      waiters.push(() => {
        active += 1;
        resolve();
      });
    });
  };

  return {
    async run<T>(task: () => T | Promise<T>): Promise<T> {
      await acquire();
      try {
        return await task();
      } finally {
        release();
      }
    },
    get active(): number {
      return active;
    },
  };
}

export const coldReadGate = createColdReadGate();
