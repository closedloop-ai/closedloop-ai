import { type TransactionClient, withDb } from "@repo/database";

export type RecordWriteInTransaction<T> = (
  tx: TransactionClient,
  written: T
) => Promise<void>;

export function writeInShape<T, R>(
  record: RecordWriteInTransaction<T> | undefined,
  shapes: {
    unrecorded: () => Promise<R>;
    recorded: (record: RecordWriteInTransaction<T>) => Promise<R>;
  }
): Promise<R> {
  return record ? shapes.recorded(record) : shapes.unrecorded();
}

export function writeRecorded<T, R>(
  record: RecordWriteInTransaction<T> | undefined,
  write: () => Promise<R>,
  written: (result: R) => T
): Promise<R> {
  return writeInShape(record, {
    unrecorded: write,
    recorded: (recordWrite) =>
      withDb.tx(async (tx) => {
        const result = await write();
        await recordWrite(tx, written(result));
        return result;
      }),
  });
}

export type DeferEffect = (effect: () => void) => void;

export type FollowOnWriteStep<T> = (
  defer: DeferEffect | undefined
) => Promise<T>;

export type FollowOnWrite<T> = {
  inTransaction: (
    tx: TransactionClient,
    defer: DeferEffect
  ) => Promise<T | undefined>;
  afterCommit: () => Promise<T | undefined>;
};

export function followOnWrite<T>(
  record: RecordWriteInTransaction<T> | undefined,
  write: FollowOnWriteStep<T>
): FollowOnWrite<T> {
  return {
    inTransaction: (tx, defer) =>
      writeInShape(record, {
        unrecorded: () => Promise.resolve(undefined),
        recorded: async (recordWrite) => {
          const written = await write(defer);
          await recordWrite(tx, written);
          return written;
        },
      }),
    afterCommit: () =>
      writeInShape(record, {
        unrecorded: () => write(undefined),
        recorded: () => Promise.resolve(undefined),
      }),
  };
}

export function mapRecordedWrite<T, U>(
  record: RecordWriteInTransaction<U> | undefined,
  map: (written: T) => U
): RecordWriteInTransaction<T> | undefined {
  if (!record) {
    return undefined;
  }
  return (tx, written) => record(tx, map(written));
}
