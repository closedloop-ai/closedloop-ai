import pg from "pg";

export type ObservedStatement = {
  sql: string;
  values: unknown[];
  rows: number;
};

type QueryArgs = [unknown, ...unknown[]];

export async function observeStatements<T>(
  fn: () => Promise<T>
): Promise<{ result: T; statements: ObservedStatement[] }> {
  const statements: ObservedStatement[] = [];
  const original = pg.Client.prototype.query;
  const patched = function observed(this: pg.Client, ...args: QueryArgs) {
    const sql = statementText(args[0]);
    const values = statementValues(args);
    const callback = args.at(-1);
    if (typeof callback !== "function") {
      const result = Reflect.apply(original, this, args) as
        | Promise<{ rows?: unknown[] }>
        | undefined;
      if (typeof result?.then !== "function") {
        statements.push({ sql, values, rows: -1 });
        return result;
      }
      return result.then(
        (value) => {
          statements.push({ sql, values, rows: value?.rows?.length ?? -1 });
          return value;
        },
        (error: unknown) => {
          statements.push({ sql, values, rows: -1 });
          throw error;
        }
      );
    }
    const wrapped = (error: unknown, result: { rows?: unknown[] }) => {
      statements.push({ sql, values, rows: result?.rows?.length ?? -1 });
      return (callback as (e: unknown, r: unknown) => unknown)(error, result);
    };
    return Reflect.apply(original, this, [...args.slice(0, -1), wrapped]);
  };
  pg.Client.prototype.query = patched as typeof pg.Client.prototype.query;
  try {
    const result = await fn();
    return { result, statements };
  } finally {
    pg.Client.prototype.query = original;
  }
}

export function matching(
  statements: readonly ObservedStatement[],
  pattern: RegExp
): ObservedStatement[] {
  return statements.filter((statement) => pattern.test(statement.sql));
}

function statementText(config: unknown): string {
  if (typeof config === "string") {
    return config;
  }
  const text = (config as { text?: unknown } | null)?.text;
  return typeof text === "string" ? text : "";
}

function statementValues(args: QueryArgs): unknown[] {
  const onConfig = (args[0] as { values?: unknown } | null)?.values;
  if (Array.isArray(onConfig)) {
    return onConfig;
  }
  return Array.isArray(args[1]) ? args[1] : [];
}
