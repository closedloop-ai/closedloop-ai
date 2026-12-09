import { performance } from "node:perf_hooks";

export type CapturedStatement = {
  sql: string;
  args: readonly unknown[];
};

export function withStatementSpy<TFactory extends object>(
  factory: TFactory,
  observers: StatementObservers
): TFactory {
  return new Proxy(factory, {
    get(target, prop) {
      const original = Reflect.get(target, prop);
      if (prop === "connect") {
        const connect = original as (...args: unknown[]) => Promise<object>;
        return async (...args: unknown[]) =>
          spyOnAdapterQueries(await connect.call(target, ...args), observers);
      }
      if (typeof original === "function") {
        return original.bind(target);
      }
      return original;
    },
  });
}

function spyOnAdapterQueries<T extends object>(
  adapter: T,
  observers: StatementObservers
): T {
  return new Proxy(adapter, {
    get(target, prop) {
      const original = Reflect.get(target, prop);
      if (typeof original !== "function") {
        return original;
      }
      if (prop === "queryRaw") {
        const queryRaw = original as (query: CapturedStatement) => unknown;
        return (query: CapturedStatement) =>
          runObservedQuery(queryRaw, target, query, observers);
      }
      if (prop === "executeRaw") {
        const executeRaw = original as (query: CapturedStatement) => unknown;
        return (query: CapturedStatement) =>
          runObservedQuery(executeRaw, target, query, {
            onStatementSettled: observers.onStatementSettled,
          });
      }
      if (prop === "startTransaction" && hasStatementObserver(observers)) {
        const startTransaction = original as (
          ...args: unknown[]
        ) => Promise<object>;
        return async (...args: unknown[]) =>
          spyOnAdapterQueries(
            await startTransaction.call(target, ...args),
            observers
          );
      }
      return original.bind(target);
    },
  });
}

function runObservedQuery<T extends object>(
  queryRaw: (query: CapturedStatement) => unknown,
  target: T,
  query: CapturedStatement,
  observers: StatementObservers
): unknown {
  observers.onStatement?.({ sql: query.sql, args: [...query.args] });
  const { onStatementSettled } = observers;
  if (!onStatementSettled) {
    return queryRaw.call(target, query);
  }
  const startedAt = performance.now();
  const result = queryRaw.call(target, query);
  const settled = (): void => {
    try {
      onStatementSettled(query.sql, performance.now() - startedAt);
    } catch {}
  };
  if (!isThenable(result)) {
    settled();
    return result;
  }
  result.then(settled, settled);
  return result;
}

export function isThenable(value: unknown): value is PromiseLike<unknown> {
  return (
    value !== null &&
    typeof value === "object" &&
    typeof (value as { then?: unknown }).then === "function"
  );
}

export type StatementObservers = {
  onStatement?: (statement: CapturedStatement) => void;
  onStatementSettled?: (sql: string, durationMs: number) => void;
};

export function hasStatementObserver(observers: StatementObservers): boolean {
  return Boolean(observers.onStatement || observers.onStatementSettled);
}
