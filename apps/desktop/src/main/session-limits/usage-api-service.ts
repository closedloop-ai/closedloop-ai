import {
  SessionLimitSnapshotSource,
  type SessionLimitsSnapshotStore,
  sessionLimitsSnapshotStore,
} from "./snapshot-store.js";
import {
  fetchUsageSnapshot,
  type UsageApiClientDeps,
  type UsageFetchFailure,
} from "./usage-api-client.js";

export const USAGE_REFRESH_INTERVAL_MS = 5 * 60 * 1000;

export type UsageApiServiceDeps = {
  client: UsageApiClientDeps;
  isEnabled?: () => boolean;
  store?: SessionLimitsSnapshotStore;
  nowMs?: () => number;
  intervalMs?: number;
  setIntervalFn?: (
    handler: () => void,
    ms: number
  ) => ReturnType<typeof setInterval>;
  clearIntervalFn?: (handle: ReturnType<typeof setInterval>) => void;
  onResult?: (
    outcome: { ok: true } | { ok: false; reason: UsageFetchFailure }
  ) => void;
};

export class UsageApiService {
  readonly #deps: UsageApiServiceDeps;
  readonly #store: SessionLimitsSnapshotStore;
  readonly #isEnabled: () => boolean;
  readonly #nowMs: () => number;
  readonly #intervalMs: number;
  readonly #setIntervalFn: NonNullable<UsageApiServiceDeps["setIntervalFn"]>;
  readonly #clearIntervalFn: NonNullable<
    UsageApiServiceDeps["clearIntervalFn"]
  >;
  #handle: ReturnType<typeof setInterval> | null = null;
  #disposed = false;

  constructor(deps: UsageApiServiceDeps) {
    this.#deps = deps;
    this.#store = deps.store ?? sessionLimitsSnapshotStore;
    this.#isEnabled = deps.isEnabled ?? (() => false);
    this.#nowMs = deps.nowMs ?? Date.now;
    this.#intervalMs = deps.intervalMs ?? USAGE_REFRESH_INTERVAL_MS;
    this.#setIntervalFn =
      deps.setIntervalFn ?? ((handler, ms) => setInterval(handler, ms));
    this.#clearIntervalFn =
      deps.clearIntervalFn ?? ((handle) => clearInterval(handle));
  }

  async refreshNow(): Promise<boolean> {
    if (this.#disposed || !this.#isEnabled()) {
      return false;
    }
    let result: Awaited<ReturnType<typeof fetchUsageSnapshot>>;
    try {
      result = await fetchUsageSnapshot(this.#deps.client);
    } catch {
      this.#deps.onResult?.({ ok: false, reason: "network" });
      return false;
    }

    if (this.#disposed) {
      return false;
    }

    if (!result.ok) {
      this.#deps.onResult?.({ ok: false, reason: result.reason });
      return false;
    }

    this.#store.record({
      source: SessionLimitSnapshotSource.UsageApi,
      fetchedAtMs: this.#nowMs(),
      limits: result.snapshot,
    });
    this.#deps.onResult?.({ ok: true });
    return true;
  }

  start(): void {
    if (this.#disposed || this.#handle !== null || !this.#isEnabled()) {
      return;
    }
    this.#handle = this.#setIntervalFn(() => {
      this.refreshNow().catch(() => undefined);
    }, this.#intervalMs);
    this.refreshNow().catch(() => undefined);
  }

  stop(): void {
    if (this.#handle !== null) {
      this.#clearIntervalFn(this.#handle);
      this.#handle = null;
    }
  }

  dispose(): void {
    this.stop();
    this.#disposed = true;
  }
}
