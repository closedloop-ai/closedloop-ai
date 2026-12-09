import type * as DatabaseModule from "@repo/database";

const statements: string[] = [];

export function occurrences(
  entries: readonly string[],
  statement: string
): number {
  return entries.filter((entry) => entry === statement).length;
}

export function startCounting(): () => string[] {
  statements.length = 0;
  return () => [...statements];
}

export function countingWithDb(
  actual: typeof DatabaseModule
): typeof DatabaseModule.withDb {
  const counted = ((fn: (db: unknown) => unknown) =>
    actual.withDb((db) =>
      fn(countingClient(db) as never)
    )) as unknown as typeof DatabaseModule.withDb;
  counted.tx = ((fn: (tx: unknown) => unknown, options?: unknown) =>
    actual.withDb.tx(
      (tx) => fn(countingClient(tx) as never) as never,
      options as never
    )) as unknown as typeof DatabaseModule.withDb.tx;
  return counted;
}

function countingClient(db: object): object {
  return new Proxy(db, {
    get(target, property) {
      const value = Reflect.get(target, property);
      if (
        typeof property !== "string" ||
        property.startsWith("$") ||
        property.startsWith("_") ||
        typeof value !== "object" ||
        value === null
      ) {
        return typeof value === "function" ? value.bind(target) : value;
      }
      return new Proxy(value, {
        get(model, operation) {
          const method = Reflect.get(model, operation);
          if (typeof method !== "function" || typeof operation !== "string") {
            return method;
          }
          return (...args: unknown[]) => {
            statements.push(`${property}.${operation}`);
            return Reflect.apply(method, model, args);
          };
        },
      });
    },
  });
}
