import { AsyncLocalStorage } from "node:async_hooks";

const readCancellationScope = new AsyncLocalStorage<string>();

export function runWithReadCancellationToken<T>(
  token: string | undefined,
  fn: () => Promise<T>
): Promise<T> {
  if (token === undefined) {
    return fn();
  }
  return readCancellationScope.run(token, fn);
}

export function currentReadCancellationToken(): string | undefined {
  return readCancellationScope.getStore();
}
