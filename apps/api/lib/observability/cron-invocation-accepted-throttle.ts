import { FixedWindowEmissionThrottle } from "./fixed-window-emission-throttle";

export const CRON_INVOCATION_ACCEPTED_WINDOW_MS = 3_600_000;

export const CRON_INVOCATION_ACCEPTED_MAX_ENTRIES = 32;

export type CronInvocationAcceptedKeyParts = {
  route: string;
};

export type CronInvocationAcceptedThrottleDecision = {
  emit: boolean;
  flushedSuppressedCount: number;
};

export type CronInvocationAcceptedThrottleOptions = {
  windowMs?: number;
  maxEntries?: number;
};

export class CronInvocationAcceptedThrottle {
  private readonly throttle: FixedWindowEmissionThrottle<CronInvocationAcceptedKeyParts>;

  constructor(options: CronInvocationAcceptedThrottleOptions = {}) {
    this.throttle =
      new FixedWindowEmissionThrottle<CronInvocationAcceptedKeyParts>({
        windowMs: options.windowMs ?? CRON_INVOCATION_ACCEPTED_WINDOW_MS,
        maxEntries: options.maxEntries ?? CRON_INVOCATION_ACCEPTED_MAX_ENTRIES,
      });
  }

  record(
    parts: CronInvocationAcceptedKeyParts,
    now: number
  ): CronInvocationAcceptedThrottleDecision {
    return this.throttle.record(parts.route, parts, now);
  }

  get size(): number {
    return this.throttle.size;
  }

  clear(): void {
    this.throttle.clear();
  }
}

export const cronInvocationAcceptedThrottle =
  new CronInvocationAcceptedThrottle();
