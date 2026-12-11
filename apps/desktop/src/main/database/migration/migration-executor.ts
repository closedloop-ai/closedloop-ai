import {
  type Client,
  type Config,
  createClient,
  type InValue,
  type Transaction,
} from "@libsql/client";
import { connectionPragmaStatements } from "../connection-pragmas.js";

type Results<T extends Record<string, unknown> = Record<string, unknown>> = {
  rows: T[];
  affectedRows: number;
};

export type SqliteExecutor = {
  exec(query: string): Promise<Results[]>;
  query<T extends Record<string, unknown> = Record<string, unknown>>(
    query: string,
    params?: unknown[]
  ): Promise<Results<T>>;
};

type TransactionalSqliteExecutor = SqliteExecutor & {
  transaction<T>(callback: (tx: SqliteExecutor) => Promise<T>): Promise<T>;
};

export type SqliteClient = TransactionalSqliteExecutor & {
  close(): Promise<void>;
};

function translateParams(sql: string): string {
  return sql.replace(/\$(\d+)/g, "?$1");
}

function coerceArg(value: unknown): InValue {
  if (value === undefined || value === null) {
    return null;
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (value instanceof Uint8Array || value instanceof ArrayBuffer) {
    return value;
  }
  if (typeof value === "object") {
    return JSON.stringify(value);
  }
  if (
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "bigint" ||
    typeof value === "boolean"
  ) {
    return value;
  }
  return String(value);
}

type LibsqlRunner = Pick<Client, "execute" | "executeMultiple">;

function toResults<T extends Record<string, unknown>>(rs: {
  rows: unknown[];
  columns: string[];
  rowsAffected: number;
}): Results<T> {
  const { columns } = rs;
  const rows = rs.rows.map((raw) => {
    const row = raw as Record<number, unknown>;
    const obj: Record<string, unknown> = {};
    for (let i = 0; i < columns.length; i++) {
      obj[columns[i]] = row[i];
    }
    return obj as T;
  });
  return { rows, affectedRows: rs.rowsAffected };
}

function makeExecutor(runner: LibsqlRunner): SqliteExecutor {
  return {
    async exec(query: string): Promise<Results[]> {
      await runner.executeMultiple(translateParams(query));
      return [];
    },
    async query<T extends Record<string, unknown> = Record<string, unknown>>(
      query: string,
      params?: unknown[]
    ): Promise<Results<T>> {
      const rs = await runner.execute({
        sql: translateParams(query),
        args: (params ?? []).map(coerceArg),
      });
      return toResults<T>(rs);
    },
  };
}

export async function openMigrationDatabase(
  filePath: string
): Promise<{ db: SqliteClient; config: Config }> {
  const config: Config = { url: `file:${filePath}`, intMode: "number" };
  const writer = createClient(config);
  for (const statement of connectionPragmaStatements("writer")) {
    await writer.execute(statement);
  }

  let writeTail: Promise<unknown> = Promise.resolve();
  const exclusive = <T>(fn: () => Promise<T>): Promise<T> => {
    const run = writeTail.then(fn, fn);
    writeTail = run.then(
      () => undefined,
      () => undefined
    );
    return run;
  };

  const executor = makeExecutor(writer);
  const db: SqliteClient = {
    exec(query: string): Promise<Results[]> {
      return exclusive(() => executor.exec(query));
    },
    query<T extends Record<string, unknown> = Record<string, unknown>>(
      query: string,
      params?: unknown[]
    ): Promise<Results<T>> {
      return exclusive(() => executor.query<T>(query, params));
    },
    transaction<T>(callback: (tx: SqliteExecutor) => Promise<T>): Promise<T> {
      return exclusive(async () => {
        const tx: Transaction = await writer.transaction("write");
        try {
          const value = await callback(makeExecutor(tx));
          await tx.commit();
          return value;
        } catch (error) {
          await tx.rollback().catch(() => undefined);
          throw error;
        }
      });
    },
    close(): Promise<void> {
      writer.close();
      return Promise.resolve();
    },
  };
  return { db, config };
}
