import { FixedWindowEmissionThrottle } from "./fixed-window-emission-throttle";

export const CRON_SECRET_REJECTED_WINDOW_MS = 60_000;

export const CRON_SECRET_REJECTED_MAX_ENTRIES = 64;

const KEY_DELIMITER = "|";

export type CronSecretRejectionKeyParts = {
  route: string;
  authorizationHeaderPresent: boolean;
};

export type CronSecretRejectionThrottleDecision = {
  emit: boolean;
  flushedSuppressedCount: number;
};

export type CronSecretRejectionThrottleOptions = {
  windowMs?: number;
  maxEntries?: number;
};

export class CronSecretRejectionThrottle {
  private readonly throttle: FixedWindowEmissionThrottle<CronSecretRejectionKeyParts>;

  constructor(options: CronSecretRejectionThrottleOptions = {}) {
    this.throttle =
      new FixedWindowEmissionThrottle<CronSecretRejectionKeyParts>({
        windowMs: options.windowMs ?? CRON_SECRET_REJECTED_WINDOW_MS,
        maxEntries: options.maxEntries ?? CRON_SECRET_REJECTED_MAX_ENTRIES,
      });
  }

  record(
    parts: CronSecretRejectionKeyParts,
    now: number
  ): CronSecretRejectionThrottleDecision {
    return this.throttle.record(
      `${parts.route}${KEY_DELIMITER}${String(parts.authorizationHeaderPresent)}`,
      parts,
      now
    );
  }

  get size(): number {
    return this.throttle.size;
  }

  clear(): void {
    this.throttle.clear();
  }
}

export const cronSecretRejectionThrottle = new CronSecretRejectionThrottle();
