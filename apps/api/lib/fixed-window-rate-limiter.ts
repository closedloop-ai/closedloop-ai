export const FIXED_WINDOW_RATE_LIMIT_MAX_REQUESTS = 120;
export const FIXED_WINDOW_RATE_LIMIT_WINDOW_MS = 60_000;
export const FIXED_WINDOW_RATE_LIMIT_MAX_ENTRIES = 10_000;

type RateLimitEntry = {
  count: number;
  resetAt: number;
};

export type FixedWindowRateLimiterOptions = {
  maxEntries?: number;
  maxRequests?: number;
  windowMs?: number;
};

export class FixedWindowRateLimiter {
  private readonly entries = new Map<string, RateLimitEntry>();
  private readonly maxEntries: number;
  private readonly maxRequests: number;
  private readonly windowMs: number;

  constructor(options: FixedWindowRateLimiterOptions = {}) {
    this.maxEntries = options.maxEntries ?? FIXED_WINDOW_RATE_LIMIT_MAX_ENTRIES;
    this.maxRequests =
      options.maxRequests ?? FIXED_WINDOW_RATE_LIMIT_MAX_REQUESTS;
    this.windowMs = options.windowMs ?? FIXED_WINDOW_RATE_LIMIT_WINDOW_MS;
  }

  attempt(key: string, now: number, cost = 1): boolean {
    this.pruneExpired(now);

    const current = this.entries.get(key);
    if (!current || now >= current.resetAt) {
      this.entries.set(key, { count: cost, resetAt: now + this.windowMs });
      this.pruneOldestEntries();
      return true;
    }

    if (current.count + cost > this.maxRequests) {
      return false;
    }

    current.count += cost;
    return true;
  }

  clear(): void {
    this.entries.clear();
  }

  private pruneExpired(now: number): void {
    for (const [key, entry] of this.entries) {
      if (now >= entry.resetAt) {
        this.entries.delete(key);
      }
    }
  }

  private pruneOldestEntries(): void {
    while (this.entries.size > this.maxEntries) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey === undefined) {
        return;
      }
      this.entries.delete(oldestKey);
    }
  }
}

export function fixedWindowRetryAfterSeconds(windowMs: number): number {
  return Math.max(1, Math.ceil(windowMs / 1000));
}

export const FIXED_WINDOW_RATE_LIMIT_RETRY_AFTER_SECONDS =
  fixedWindowRetryAfterSeconds(FIXED_WINDOW_RATE_LIMIT_WINDOW_MS);
