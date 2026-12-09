import {
  getMemoryPressure,
  type MemoryPressure,
} from "./db-host-memory-watchdog.js";
import { throwIfStoreReadCancelled } from "./store-read-cancellation.js";

export async function yieldDbHostLoop(): Promise<void> {
  await new Promise<void>((resolve) => {
    setImmediate(resolve);
  });
  throwIfStoreReadCancelled();
}

const PRESSURE_DELAY_MS = 100;
const PRESSURE_MAX_WAITS = 50;

export async function yieldDbHostLoopUnderMemoryPressure(opts?: {
  getPressure?: () => MemoryPressure;
  delayMs?: number;
  maxWaits?: number;
  log?: (message: string) => void;
}): Promise<void> {
  const getPressure = opts?.getPressure ?? getMemoryPressure;
  const delayMs = opts?.delayMs ?? PRESSURE_DELAY_MS;
  const maxWaits = opts?.maxWaits ?? PRESSURE_MAX_WAITS;
  const log = opts?.log;
  let waits = 0;
  while (waits < maxWaits && getPressure().level === "high") {
    if (waits === 0) {
      log?.(
        `db-host backfill parking under memory pressure (up to ${maxWaits} × ${delayMs}ms)`
      );
    }
    waits += 1;
    await new Promise((resolve) => {
      setTimeout(resolve, delayMs);
    });
  }
  if (waits === maxWaits && getPressure().level === "high") {
    log?.(
      `db-host backfill proceeding after ${maxWaits} memory-pressure waits (still high)`
    );
  }
  await yieldDbHostLoop();
}

export async function awaitMemoryPressureClearForAdmission(opts?: {
  getPressure?: () => MemoryPressure;
  delayMs?: number;
  maxWaits?: number;
  log?: (message: string) => void;
}): Promise<void> {
  const getPressure = opts?.getPressure ?? getMemoryPressure;
  const delayMs = opts?.delayMs ?? PRESSURE_DELAY_MS;
  const maxWaits = opts?.maxWaits ?? PRESSURE_MAX_WAITS;
  const log = opts?.log;
  let waits = 0;
  while (waits < maxWaits && getPressure().level === "high") {
    if (waits === 0) {
      log?.(
        `db-host heavy-op admission deferring under memory pressure (up to ${maxWaits} × ${delayMs}ms)`
      );
    }
    waits += 1;
    await new Promise((resolve) => {
      setTimeout(resolve, delayMs);
    });
  }
  if (waits === maxWaits && getPressure().level === "high") {
    log?.(
      `db-host heavy-op admitted after ${maxWaits} memory-pressure waits (still high)`
    );
  }
}
