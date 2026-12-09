import type { DesktopPrisma } from "../src/main/database/prisma-client.js";

export type RecordedWrite = {
  model: string;
  method: string;
  args: Record<string, unknown>;
};

const WIDE_WRITE_METHODS: ReadonlySet<string> = new Set([
  "create",
  "update",
  "upsert",
  "delete",
]);

export const WIDE_READ_METHODS: ReadonlySet<string> = new Set([
  "findFirst",
  "findFirstOrThrow",
  "findMany",
  "findUnique",
  "findUniqueOrThrow",
]);

function isDelegateName(prop: string | symbol): prop is string {
  return (
    typeof prop === "string" && !prop.startsWith("$") && !prop.startsWith("_")
  );
}

function proxyDelegate<T extends object>(
  model: string,
  delegate: T,
  calls: RecordedWrite[],
  methods: ReadonlySet<string>
): T {
  return new Proxy(delegate, {
    get(target, prop, receiver) {
      const value = Reflect.get(target, prop, receiver);
      if (
        typeof prop === "string" &&
        methods.has(prop) &&
        typeof value === "function"
      ) {
        return (args: Record<string, unknown>) => {
          calls.push({ model, method: prop, args });
          return Reflect.apply(value, target, [args]);
        };
      }
      return value;
    },
  });
}

function proxyClient<T extends object>(
  client: T,
  calls: RecordedWrite[],
  rawQueries: string[],
  methods: ReadonlySet<string>
): T {
  return new Proxy(client, {
    get(target, prop, receiver) {
      const value = Reflect.get(target, prop, receiver);
      if (prop === "$queryRawUnsafe" && typeof value === "function") {
        return (query: string, ...params: unknown[]) => {
          rawQueries.push(query);
          return Reflect.apply(value, target, [query, ...params]);
        };
      }
      if (prop === "$transaction" && typeof value === "function") {
        return (arg: unknown, ...rest: unknown[]) => {
          if (typeof arg === "function") {
            const inner = arg as (tx: object) => unknown;
            return Reflect.apply(value, target, [
              (tx: object) =>
                inner(proxyClient(tx, calls, rawQueries, methods)),
              ...rest,
            ]);
          }
          return Reflect.apply(value, target, [arg, ...rest]);
        };
      }
      if (
        !isDelegateName(prop) ||
        value === null ||
        typeof value !== "object"
      ) {
        return value;
      }
      return proxyDelegate(prop, value, calls, methods);
    },
  });
}

export type RecordedPrisma = {
  prisma: DesktopPrisma;
  calls: RecordedWrite[];
  rawQueries: string[];
  callsFor: (model: string, method: string) => RecordedWrite[];
  only: (model: string, method: string) => RecordedWrite;
  reset: () => void;
};

export function recordDesktopWrites(prisma: DesktopPrisma): RecordedPrisma {
  return recordDesktopCalls(prisma, WIDE_WRITE_METHODS);
}

export function recordDesktopCalls(
  prisma: DesktopPrisma,
  methods: ReadonlySet<string>
): RecordedPrisma {
  const calls: RecordedWrite[] = [];
  const rawQueries: string[] = [];
  const wrapped = new Proxy(prisma, {
    get(target, prop, receiver) {
      const value = Reflect.get(target, prop, receiver);
      if (
        (prop === "write" || prop === "read") &&
        typeof value === "function"
      ) {
        return (fn: (client: object) => unknown, ...rest: unknown[]) =>
          Reflect.apply(value, target, [
            (client: object) =>
              fn(proxyClient(client, calls, rawQueries, methods)),
            ...rest,
          ]);
      }
      if (prop === "client" && value !== null && typeof value === "object") {
        return proxyClient(value, calls, rawQueries, methods);
      }
      return value;
    },
  });
  const callsFor = (model: string, method: string) =>
    calls.filter((c) => c.model === model && c.method === method);
  return {
    prisma: wrapped,
    calls,
    rawQueries,
    callsFor,
    only: (model, method) => {
      const found = callsFor(model, method);
      if (found.length !== 1) {
        throw new Error(
          `expected exactly one ${model}.${method} write, saw ${found.length}`
        );
      }
      return found[0];
    },
    reset: () => {
      calls.length = 0;
      rawQueries.length = 0;
    },
  };
}

export function assertNarrowedTo(
  write: RecordedWrite,
  expected: Record<string, true>,
  label: string
): void {
  const select = write.args.select;
  if (select === undefined) {
    throw new Error(
      `${label}: ${write.model}.${write.method} has no \`select\` — it RETURNINGs every column`
    );
  }
  const actual = sortedKeys(select);
  const want = sortedKeys(expected);
  if (actual !== want) {
    throw new Error(
      `${label}: ${write.model}.${write.method} selects ${actual}, expected the primary key ${want}`
    );
  }
}

export const P2025 = "P2025";

export function isP2025(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === P2025
  );
}

function sortedKeys(value: unknown): string {
  if (typeof value !== "object" || value === null) {
    return JSON.stringify(value);
  }
  const entries = Object.entries(value as Record<string, unknown>).sort(
    ([a], [b]) => a.localeCompare(b)
  );
  return JSON.stringify(Object.fromEntries(entries));
}
