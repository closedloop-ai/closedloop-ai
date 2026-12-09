export type ConcurrencyLimiter = {
  tryAcquire: () => boolean;
  release: () => void;
  inFlight: () => number;
  readonly max: number;
};

export function createConcurrencyLimiter(max: number): ConcurrencyLimiter {
  const ceiling = Number.isFinite(max) && max >= 1 ? Math.floor(max) : 1;
  let current = 0;

  return {
    tryAcquire(): boolean {
      if (current >= ceiling) {
        return false;
      }
      current += 1;
      return true;
    },
    release(): void {
      if (current > 0) {
        current -= 1;
      }
    },
    inFlight(): number {
      return current;
    },
    max: ceiling,
  };
}
