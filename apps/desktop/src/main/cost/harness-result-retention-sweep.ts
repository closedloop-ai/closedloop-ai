import { gatewayLog } from "../logging/gateway-logger.js";
import {
  getSharedHarnessResultEnvelopeStore,
  type HarnessResultEnvelopeStore,
} from "./harness-result-retention.js";

const DEFAULT_SWEEP_INTERVAL_MS = 24 * 60 * 60 * 1000;
const TAG = "harness-result-retention";

export type HarnessResultRetentionSweepOptions = {
  store?: HarnessResultEnvelopeStore;
  intervalMs?: number;
  log?: (message: string) => void;
};

export type HarnessResultRetentionSweep = {
  sweepOnce: () => number;
  stop: () => void;
};

export function startHarnessResultRetentionSweep(
  options: HarnessResultRetentionSweepOptions = {}
): HarnessResultRetentionSweep {
  const log =
    options.log ?? ((message: string) => gatewayLog.info(TAG, message));
  const intervalMs = options.intervalMs ?? DEFAULT_SWEEP_INTERVAL_MS;

  function sweepOnce(): number {
    const store = options.store ?? getSharedHarnessResultEnvelopeStore();
    const dropped = store.pruneExpired();
    if (dropped > 0) {
      log(`retention sweep dropped ${dropped} expired envelope(s)`);
    }
    return dropped;
  }

  function guardedSweep(): void {
    try {
      sweepOnce();
    } catch (error) {
      log(
        `retention sweep failed: ${error instanceof Error ? error.name : "non-error throw"}`
      );
    }
  }

  guardedSweep();
  let timer: ReturnType<typeof setInterval> | null = setInterval(
    guardedSweep,
    intervalMs
  );
  timer.unref?.();

  return {
    sweepOnce,
    stop(): void {
      if (timer === null) {
        return;
      }
      clearInterval(timer);
      timer = null;
    },
  };
}
