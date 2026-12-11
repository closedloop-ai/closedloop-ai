import type { PrismaPg } from "@prisma/adapter-pg";
import { resolveServerGlobalAsyncLocalStorage } from "./server-global-slot";

type DriverAdapter = Awaited<ReturnType<PrismaPg["connect"]>>;
type DriverTransaction = Awaited<ReturnType<DriverAdapter["startTransaction"]>>;
type DriverQuery = Parameters<DriverTransaction["queryRaw"]>[0];

type StatementDeadline = {
  deadlineMs: number;
  tail: Promise<void>;
};

export async function withStatementDeadline<T>(
  deadlineMs: number,
  fn: () => PromiseLike<T>
): Promise<T> {
  return await deadlineStorage.run(
    { deadlineMs, tail: Promise.resolve() },
    async () => await fn()
  );
}

export function boundTransactionStatements(factory: PrismaPg): PrismaPg {
  const connect = factory.connect;
  factory.connect = async () => {
    const adapter = await connect.call(factory);
    const startTransaction = adapter.startTransaction.bind(adapter);
    adapter.startTransaction = async (isolationLevel) =>
      armEachStatement(await startTransaction(isolationLevel));
    return adapter;
  };
  return factory;
}

export function armEachStatement(tx: DriverTransaction): DriverTransaction {
  const queryRaw = tx.queryRaw.bind(tx);
  const executeRaw = tx.executeRaw.bind(tx);
  tx.queryRaw = (query) => runBounded(executeRaw, query, queryRaw);
  tx.executeRaw = (query) => runBounded(executeRaw, query, executeRaw);
  return tx;
}

async function runBounded<R>(
  executeRaw: DriverTransaction["executeRaw"],
  query: DriverQuery,
  run: (query: DriverQuery) => Promise<R>
): Promise<R> {
  const deadline = deadlineStorage.getStore();
  if (deadline === undefined || TRANSACTION_CONTROL.test(query.sql)) {
    return await run(query);
  }
  const previous = deadline.tail;
  let release = noop;
  deadline.tail = new Promise((resolve) => {
    release = resolve;
  });
  try {
    await previous;
    const remainingMs = Math.max(
      1,
      Math.floor(deadline.deadlineMs - Date.now())
    );
    await executeRaw({
      sql: `SET LOCAL statement_timeout = '${remainingMs}ms'`,
      args: [],
      argTypes: [],
    });
    return await run(query);
  } finally {
    release();
  }
}

function noop(): void {}

const deadlineStorage = resolveServerGlobalAsyncLocalStorage<StatementDeadline>(
  "closedloop.database.statementDeadlineStorage"
);

const TRANSACTION_CONTROL = /^\s*(?:SAVEPOINT|RELEASE|ROLLBACK)\b/i;
