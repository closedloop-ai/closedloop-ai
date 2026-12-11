const WINDOW_MS = 60_000;

type RateLimiter = {
  isRateLimited: (key: string) => boolean;
  remove: (key: string) => void;
  prune: () => void;
};

export function createRateLimiter(
  maxPerWindow: number,
  windowMs = WINDOW_MS
): RateLimiter {
  const timestamps = new Map<string, number[]>();

  function isRateLimited(key: string): boolean {
    const now = Date.now();
    const windowStart = now - windowMs;
    const existing = timestamps.get(key) ?? [];
    const recent = existing.filter((t) => t > windowStart);

    if (recent.length >= maxPerWindow) {
      timestamps.set(key, recent);
      return true;
    }

    recent.push(now);
    timestamps.set(key, recent);
    return false;
  }

  function remove(key: string): void {
    timestamps.delete(key);
  }

  function prune(): void {
    const windowStart = Date.now() - windowMs;
    for (const [key, entries] of timestamps) {
      if (!entries.some((t) => t > windowStart)) {
        timestamps.delete(key);
      }
    }
  }

  return { isRateLimited, remove, prune };
}
