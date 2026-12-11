const DEFAULT_STALE_SERVE_COOLDOWN_MS = 4000;
const DEFAULT_MAX_CONCURRENCY = 1;

type CacheEntry = {
  value: unknown;
  computedAtEpoch: number;
  computedAtMs: number;
};

type InsightsCacheOptions = {
  staleServeCooldownMs?: number;
  maxConcurrency?: number;
  now?: () => number;
};

export class InsightsResultCache {
  private dataEpoch = 0;
  private readonly entries = new Map<string, CacheEntry>();
  private readonly inFlight = new Map<string, Promise<unknown>>();
  private running = 0;
  private readonly waiters: Array<() => void> = [];

  private readonly staleServeCooldownMs: number;
  private readonly maxConcurrency: number;
  private readonly now: () => number;

  constructor(options: InsightsCacheOptions = {}) {
    this.staleServeCooldownMs =
      options.staleServeCooldownMs ?? DEFAULT_STALE_SERVE_COOLDOWN_MS;
    this.maxConcurrency = Math.max(
      1,
      options.maxConcurrency ?? DEFAULT_MAX_CONCURRENCY
    );
    this.now = options.now ?? Date.now;
  }

  bumpDataEpoch(): void {
    this.dataEpoch++;
  }

  get epoch(): number {
    return this.dataEpoch;
  }

  get(
    key: string,
    compute: (markReadStart: () => void) => Promise<unknown>
  ): Promise<unknown> {
    const entry = this.entries.get(key);
    if (entry) {
      if (entry.computedAtEpoch === this.dataEpoch) {
        return Promise.resolve(entry.value);
      }
      if (this.now() - entry.computedAtMs < this.staleServeCooldownMs) {
        return Promise.resolve(entry.value);
      }
    }

    const existing = this.inFlight.get(key);
    if (existing) {
      return existing;
    }

    const promise = this.computeAndStore(key, compute).finally(() => {
      this.inFlight.delete(key);
    });
    this.inFlight.set(key, promise);
    return promise;
  }

  private async computeAndStore(
    key: string,
    compute: (markReadStart: () => void) => Promise<unknown>
  ): Promise<unknown> {
    await this.acquire();
    let epochAtRead = this.dataEpoch;
    const markReadStart = () => {
      epochAtRead = this.dataEpoch;
    };
    try {
      const value = await compute(markReadStart);
      this.entries.set(key, {
        value,
        computedAtEpoch: epochAtRead,
        computedAtMs: this.now(),
      });
      return value;
    } finally {
      this.release();
    }
  }

  private acquire(): Promise<void> {
    if (this.running < this.maxConcurrency) {
      this.running++;
      return Promise.resolve();
    }
    return new Promise<void>((resolve) => {
      this.waiters.push(() => {
        this.running++;
        resolve();
      });
    });
  }

  private release(): void {
    this.running--;
    const next = this.waiters.shift();
    if (next) {
      next();
    }
  }
}

export function insightsCacheKey(args: unknown[]): string {
  return args.map((arg) => String(arg ?? "")).join("|");
}
