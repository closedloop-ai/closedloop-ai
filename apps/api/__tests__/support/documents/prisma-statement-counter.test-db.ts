import type { PrismaClient } from "@repo/database";

const RAW_OPERATIONS = new Set([
  "$queryRaw",
  "$queryRawUnsafe",
  "$executeRaw",
  "$executeRawUnsafe",
]);

const DELEGATE_OPERATIONS = new Set([
  "aggregate",
  "count",
  "create",
  "createMany",
  "createManyAndReturn",
  "delete",
  "deleteMany",
  "findFirst",
  "findFirstOrThrow",
  "findMany",
  "findUnique",
  "findUniqueOrThrow",
  "groupBy",
  "update",
  "updateMany",
  "upsert",
]);

export type StatementCounter = {
  count: number;
  enabled: boolean;
};

export function countPrismaStatements(): {
  counter: StatementCounter;
  restore: () => void;
} {
  const databaseGlobals = globalThis as unknown as {
    prisma: PrismaClient | null;
  };
  const client = databaseGlobals.prisma;
  if (!client) {
    throw new Error(
      "no Prisma client to count: issue one query before counting"
    );
  }
  const counter: StatementCounter = { count: 0, enabled: false };
  databaseGlobals.prisma = countingClient(client, counter) as PrismaClient;
  return {
    counter,
    restore: () => {
      databaseGlobals.prisma = client;
    },
  };
}

function countingClient(target: object, counter: StatementCounter): object {
  return new Proxy(target, {
    get(holder, property, receiver) {
      const value = Reflect.get(holder, property, receiver);
      if (typeof property !== "string") {
        return value;
      }
      if (typeof value === "function" && RAW_OPERATIONS.has(property)) {
        return counted(value, holder, counter);
      }
      if (typeof value === "function" && property === "$transaction") {
        return interactiveTransaction(value, holder, counter);
      }
      if (isDelegate(value)) {
        return countingDelegate(value, counter);
      }
      return typeof value === "function"
        ? (value as (...args: unknown[]) => unknown).bind(holder)
        : value;
    },
  });
}

function countingDelegate(target: object, counter: StatementCounter): object {
  return new Proxy(target, {
    get(holder, property, receiver) {
      const value = Reflect.get(holder, property, receiver);
      if (
        typeof property === "string" &&
        typeof value === "function" &&
        DELEGATE_OPERATIONS.has(property)
      ) {
        return counted(value, holder, counter);
      }
      return typeof value === "function"
        ? (value as (...args: unknown[]) => unknown).bind(holder)
        : value;
    },
  });
}

function interactiveTransaction(
  transaction: unknown,
  holder: object,
  counter: StatementCounter
) {
  return (...args: unknown[]) => {
    const [first, ...rest] = args;
    const call = transaction as (...callArgs: unknown[]) => unknown;
    if (typeof first !== "function") {
      return call.apply(holder, args);
    }
    const run = first as (client: unknown) => unknown;
    return call.apply(holder, [
      (tx: object) => run(countingClient(tx, counter)),
      ...rest,
    ]);
  };
}

function counted(
  operation: unknown,
  holder: object,
  counter: StatementCounter
) {
  return (...args: unknown[]) => {
    if (counter.enabled) {
      counter.count++;
    }
    return (operation as (...callArgs: unknown[]) => unknown).apply(
      holder,
      args
    );
  };
}

function isDelegate(value: unknown): value is object {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  return typeof Reflect.get(value, "findMany") === "function";
}
