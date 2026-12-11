import { AsyncLocalStorage } from "node:async_hooks";
import { DesktopReadCancelledError } from "../../../shared/read-cancellation-contract.js";

type ReadCancellationState = { cancelled: boolean };

const readCancellationScope = new AsyncLocalStorage<ReadCancellationState>();
const activeReads = new Map<string, Set<ReadCancellationState>>();

const preCancelledTokens = new Set<string>();
const PRE_CANCELLED_TOKEN_LIMIT = 64;

export function runStoreReadUnderCancellation<T>(
  token: string | undefined,
  run: () => Promise<T>
): Promise<T> {
  if (token === undefined) {
    return run();
  }
  const state: ReadCancellationState = {
    cancelled: preCancelledTokens.has(token),
  };
  const states = activeReads.get(token) ?? new Set<ReadCancellationState>();
  states.add(state);
  activeReads.set(token, states);
  return readCancellationScope.run(state, run).finally(() => {
    states.delete(state);
    if (states.size === 0) {
      activeReads.delete(token);
    }
  });
}

export function runOutsideStoreReadCancellation<T>(
  fn: () => Promise<T>
): Promise<T> {
  return readCancellationScope.exit(fn);
}

export function markStoreReadCancelled(token: string): boolean {
  rememberPreCancelledToken(token);
  const states = activeReads.get(token);
  if (!states || states.size === 0) {
    return false;
  }
  for (const state of states) {
    state.cancelled = true;
  }
  return true;
}

export function isStoreReadCancelled(): boolean {
  return readCancellationScope.getStore()?.cancelled === true;
}

export function throwIfStoreReadCancelled(): void {
  if (isStoreReadCancelled()) {
    throw new DesktopReadCancelledError();
  }
}

/** @internal Number of registered in-flight cancellable ops; tests only. */
export function activeStoreReadCount(): number {
  let total = 0;
  for (const states of activeReads.values()) {
    total += states.size;
  }
  return total;
}

/** @internal Size of the bounded pre-cancelled ring; tests only. */
export function preCancelledTokenCount(): number {
  return preCancelledTokens.size;
}

function rememberPreCancelledToken(token: string): void {
  if (preCancelledTokens.has(token)) {
    return;
  }
  preCancelledTokens.add(token);
  if (preCancelledTokens.size <= PRE_CANCELLED_TOKEN_LIMIT) {
    return;
  }
  const oldest = preCancelledTokens.values().next();
  if (!oldest.done) {
    preCancelledTokens.delete(oldest.value);
  }
}
