export const FIXED_WINDOW_EMISSION_WINDOW_MS = 60_000;
export const FIXED_WINDOW_EMISSION_MAX_ENTRIES = 10_000;

export const EmissionRollupCause = {
  Window: "window",
  Expiry: "expiry",
  Eviction: "eviction",
} as const;
export type EmissionRollupCause =
  (typeof EmissionRollupCause)[keyof typeof EmissionRollupCause];

export type EmissionThrottleFlushCause = Exclude<
  EmissionRollupCause,
  typeof EmissionRollupCause.Window
>;

type ThrottleEntry<TContext> = {
  resetAt: number;
  lastTouchedAt: number;
  emittedCount: number;
  suppressedCount: number;
  context: TContext;
};

export type EmissionThrottleDecision = {
  emit: boolean;
  flushedSuppressedCount: number;
};

export type EmissionThrottleFlushHandler<TContext> = (
  context: TContext,
  suppressedCount: number,
  cause: EmissionThrottleFlushCause
) => void;

export type FixedWindowEmissionThrottleOptions<TContext> = {
  windowMs?: number;
  maxEntries?: number;
  maxPerWindow?: number;
  onFlush?: EmissionThrottleFlushHandler<TContext>;
};

const EMIT_FIRST: EmissionThrottleDecision = {
  emit: true,
  flushedSuppressedCount: 0,
};

const SUPPRESS: EmissionThrottleDecision = {
  emit: false,
  flushedSuppressedCount: 0,
};

export class FixedWindowEmissionThrottle<TContext> {
  private readonly entries = new Map<string, ThrottleEntry<TContext>>();
  private readonly windowMs: number;
  private readonly maxEntries: number;
  private readonly maxPerWindow: number;
  private readonly onFlush: EmissionThrottleFlushHandler<TContext> | undefined;

  constructor(options: FixedWindowEmissionThrottleOptions<TContext> = {}) {
    this.windowMs = options.windowMs ?? FIXED_WINDOW_EMISSION_WINDOW_MS;
    this.maxEntries = options.maxEntries ?? FIXED_WINDOW_EMISSION_MAX_ENTRIES;
    this.maxPerWindow = Math.max(1, options.maxPerWindow ?? 1);
    this.onFlush = options.onFlush;
  }

  record(
    key: string,
    context: TContext,
    now: number
  ): EmissionThrottleDecision {
    return this.recordOccurrences(key, context, now, 1);
  }

  recordOccurrences(
    key: string,
    context: TContext,
    now: number,
    occurrences: number
  ): EmissionThrottleDecision {
    if (!Number.isSafeInteger(occurrences) || occurrences < 1) {
      throw new RangeError("occurrences must be a positive safe integer");
    }
    const current = this.entries.get(key);

    if (!current) {
      this.entries.set(key, {
        resetAt: now + this.windowMs,
        lastTouchedAt: now,
        emittedCount: 1,
        suppressedCount: 0,
        context,
      });
      this.evictOverflow();
      return EMIT_FIRST;
    }

    if (now >= current.resetAt) {
      const flushedSuppressedCount = current.suppressedCount;
      current.resetAt = now + this.windowMs;
      current.emittedCount = 1;
      current.suppressedCount = 0;
      current.context = context;
      this.touch(key, current, now);
      return flushedSuppressedCount > 0
        ? { emit: true, flushedSuppressedCount }
        : EMIT_FIRST;
    }

    this.touch(key, current, now);
    if (current.emittedCount < this.maxPerWindow) {
      current.emittedCount += 1;
      return EMIT_FIRST;
    }
    current.suppressedCount += occurrences;
    return SUPPRESS;
  }

  drainExpired(now: number): number {
    let dropped = 0;
    for (const [key, entry] of this.entries) {
      if (now - entry.lastTouchedAt < this.windowMs) {
        return dropped;
      }
      this.entries.delete(key);
      dropped += 1;
      if (entry.suppressedCount > 0 && this.onFlush) {
        this.onFlush(
          entry.context,
          entry.suppressedCount,
          EmissionRollupCause.Expiry
        );
      }
    }
    return dropped;
  }

  get size(): number {
    return this.entries.size;
  }

  clear(): void {
    this.entries.clear();
  }

  private touch(
    key: string,
    entry: ThrottleEntry<TContext>,
    now: number
  ): void {
    entry.lastTouchedAt = now;
    this.entries.delete(key);
    this.entries.set(key, entry);
  }

  private evictOverflow(): void {
    while (this.entries.size > this.maxEntries) {
      const oldest = this.entries.entries().next().value;
      if (oldest === undefined) {
        return;
      }
      const [oldestKey, oldestEntry] = oldest;
      this.entries.delete(oldestKey);
      if (oldestEntry.suppressedCount > 0 && this.onFlush) {
        this.onFlush(
          oldestEntry.context,
          oldestEntry.suppressedCount,
          EmissionRollupCause.Eviction
        );
      }
    }
  }
}
