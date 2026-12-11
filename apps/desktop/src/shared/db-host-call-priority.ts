import { AsyncLocalStorage } from "node:async_hooks";

const backgroundReadScope = new AsyncLocalStorage<true>();

export function runAsBackgroundDbReads<T>(fn: () => Promise<T>): Promise<T> {
  return backgroundReadScope.run(true, fn);
}

export function isBackgroundDbRead(): boolean {
  return backgroundReadScope.getStore() === true;
}
