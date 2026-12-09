import type pg from "pg";
import { createSslClient, quoteIdentifier } from "./db-utils";

const CLONE_SKIP_TABLES = new Set([
  "_prisma_migrations",
  "preview_schemas",
  "preview_schemas_observations",
]);

export const DEFAULT_CLONE_STATEMENT_TIMEOUT_MS = 600_000;

export const DEFAULT_CLONE_LOCK_TIMEOUT_MS = 60_000;

export const DEFAULT_CLONE_CONNECT_TIMEOUT_MS = 30_000;

export const COLUMNS_SQL = `SELECT
     a.attname AS column_name,
     (t.typtype = 'e') AS is_enum,
     (el.typtype = 'e') AS is_enum_array,
     CASE WHEN el.typtype = 'e' THEN el.typname ELSE t.typname END AS enum_type,
     a.attgenerated AS generated,
     a.attidentity AS identity
   FROM pg_catalog.pg_attribute a
   JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
   JOIN pg_catalog.pg_type t ON t.oid = a.atttypid
   LEFT JOIN pg_catalog.pg_type el ON el.oid = t.typelem
   WHERE c.relnamespace = to_regnamespace($1)
     AND c.relname = $2
     AND a.attnum > 0
     AND NOT a.attisdropped
   ORDER BY a.attnum`;

export type ColInfo = {
  column_name: string;
  is_enum: boolean;
  is_enum_array: boolean;
  enum_type: string;
  generated: string;
  identity: string;
};

export type CloneDeps = {
  createClient?: (
    databaseUrl: string,
    opts?: { connectionTimeoutMillis?: number }
  ) => pg.Client;
  logger?: Pick<Console, "log" | "warn" | "error">;
  env?: NodeJS.ProcessEnv;
  now?: () => number;
};

export async function getTablesInFkOrder(
  client: Pick<pg.Client, "query">,
  logger: Pick<Console, "warn">,
  namespace = "public"
): Promise<string[]> {
  const { rows: tables } = await client.query(
    `SELECT c.relname AS table_name
     FROM pg_catalog.pg_class c
     WHERE c.relnamespace = to_regnamespace($1)
       AND c.relkind = 'r'
     ORDER BY c.relname`,
    [namespace]
  );

  const allTables: string[] = tables
    .map((r: { table_name: string }) => r.table_name)
    .filter((name: string) => !CLONE_SKIP_TABLES.has(name));

  const { rows: fks } = await client.query(
    `SELECT child.relname AS child, parent.relname AS parent
     FROM pg_catalog.pg_constraint con
     JOIN pg_catalog.pg_class child ON child.oid = con.conrelid
     JOIN pg_catalog.pg_class parent ON parent.oid = con.confrelid
     WHERE con.contype = 'f'
       AND child.relnamespace = to_regnamespace($1)
       AND parent.relnamespace = to_regnamespace($1)`,
    [namespace]
  );

  const deps = new Map<string, Set<string>>();
  for (const table of allTables) {
    deps.set(table, new Set());
  }
  const droppedEdges: string[] = [];
  for (const { child, parent } of fks as { child: string; parent: string }[]) {
    if (child === parent) {
      continue;
    }
    if (deps.has(child) && deps.has(parent)) {
      deps.get(child)?.add(parent);
    } else {
      droppedEdges.push(`${child}->${parent}`);
    }
  }
  if (droppedEdges.length > 0) {
    logger.warn(
      `  ⚠️  ${droppedEdges.length} FK edge(s) outside the clone set, ordering not constrained by them: ${droppedEdges.join(", ")}`
    );
  }

  const ordered: string[] = [];
  const remaining = new Map(deps);
  while (remaining.size > 0) {
    const ready = [...remaining.entries()]
      .filter(([, parents]) => [...parents].every((p) => !remaining.has(p)))
      .map(([name]) => name);

    if (ready.length === 0) {
      const cyclic = [...remaining.keys()].sort();
      logger.warn(
        `  ⚠️  FK cycle among ${cyclic.length} table(s); cloning them in name order, FK violations possible: ${cyclic.join(", ")}`
      );
      ordered.push(...cyclic);
      break;
    }
    ready.sort();
    for (const name of ready) {
      remaining.delete(name);
      ordered.push(name);
    }
  }

  return ordered;
}

export async function cloneDataFromPublic(
  databaseUrl: string,
  schema: string,
  deps: CloneDeps = {}
): Promise<void> {
  const logger = deps.logger ?? console;
  const createClient = deps.createClient ?? createSslClient;
  const env = deps.env ?? process.env;
  const now = deps.now ?? Date.now;

  logger.log(`↪ Cloning data from public schema into ${schema}...`);
  const startedAt = now();
  let client: pg.Client | undefined;
  try {
    client = createClient(databaseUrl, {
      connectionTimeoutMillis: resolveCloneConnectTimeoutMs(env, logger),
    });
    await client.connect();

    await client.query(
      `SET lock_timeout = '${resolveCloneLockTimeoutMs(env, logger)}ms'`
    );
    await client.query(
      `SET statement_timeout = '${resolveCloneStatementTimeoutMs(env, logger)}ms'`
    );

    const tableNames = await getTablesInFkOrder(client, logger);

    if (tableNames.length === 0) {
      logger.log("  No tables to clone.");
      return;
    }

    const quoted = quoteIdentifier(schema);

    await client.query(CLONE_BEGIN_SQL);
    try {
      await client.query(
        `LOCK TABLE ${tableNames.map((table) => `"public".${quoteIdentifier(table)}`).join(", ")} IN ACCESS SHARE MODE`
      );
      const connected = client;
      await withDeferredTargetConstraints(connected, schema, async () => {
        for (const table of tableNames) {
          const quotedTable = quoteIdentifier(table);
          const { rows: targetCols } = await connected.query(COLUMNS_SQL, [
            schema,
            table,
          ]);
          if (targetCols.length === 0) {
            logger.warn(`  ${table}: skipped (missing in target schema)`);
            continue;
          }
          const { rows: sourceCols } = await connected.query(COLUMNS_SQL, [
            "public",
            table,
          ]);
          const sourceColSet = new Set(
            sourceCols.map((c: { column_name: string }) => c.column_name)
          );
          const cols = (targetCols as ColInfo[]).filter(
            (c) => sourceColSet.has(c.column_name) && isCloneableColumn(c)
          );
          if (cols.length === 0) {
            logger.warn(`  ${table}: skipped (no overlapping columns)`);
            continue;
          }
          const insertCols = cols
            .map((c: ColInfo) => quoteIdentifier(c.column_name))
            .join(", ");
          const selectCols = cols
            .map((c: ColInfo) => {
              const col = quoteIdentifier(c.column_name);
              const enumType = `${quoted}.${quoteIdentifier(c.enum_type)}`;
              if (c.is_enum) {
                return `${col}::text::${enumType}`;
              }
              if (c.is_enum_array) {
                return `${col}::text[]::${enumType}[]`;
              }
              return col;
            })
            .join(", ");
          const tableStartedAt = now();
          const { rowCount } = await connected.query(
            `INSERT INTO ${quoted}.${quotedTable} (${insertCols}) SELECT ${selectCols} FROM "public".${quotedTable}`
          );
          logger.log(
            `  ${table}: ${rowCount ?? 0} rows (${now() - tableStartedAt}ms)`
          );
        }
      });
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      throw error;
    }

    logger.log(
      `✓ Cloned ${tableNames.length} tables into ${schema} (${now() - startedAt}ms)`
    );
  } catch (error) {
    logger.error(
      `⚠️  Data clone failed after ${now() - startedAt}ms: ${
        error instanceof Error ? error.message : String(error)
      }`
    );
    throw new CloneFailedError(schema, error);
  } finally {
    if (client) {
      await client.end().catch(() => {});
    }
  }
}

export function isCloneableColumn(col: {
  generated: string;
  identity: string;
}): boolean {
  return col.generated !== "s" && col.identity !== "a";
}

function resolveCloneStatementTimeoutMs(
  env: NodeJS.ProcessEnv,
  logger: Pick<Console, "warn">
): number {
  return resolvePositiveIntEnv(
    "CLONE_STATEMENT_TIMEOUT_MS",
    env.CLONE_STATEMENT_TIMEOUT_MS,
    DEFAULT_CLONE_STATEMENT_TIMEOUT_MS,
    logger
  );
}

function resolveCloneConnectTimeoutMs(
  env: NodeJS.ProcessEnv,
  logger: Pick<Console, "warn">
): number {
  return resolvePositiveIntEnv(
    "CLONE_CONNECT_TIMEOUT_MS",
    env.CLONE_CONNECT_TIMEOUT_MS,
    DEFAULT_CLONE_CONNECT_TIMEOUT_MS,
    logger
  );
}

function resolveCloneLockTimeoutMs(
  env: NodeJS.ProcessEnv,
  logger: Pick<Console, "warn">
): number {
  return resolvePositiveIntEnv(
    "CLONE_LOCK_TIMEOUT_MS",
    env.CLONE_LOCK_TIMEOUT_MS,
    DEFAULT_CLONE_LOCK_TIMEOUT_MS,
    logger
  );
}

function resolvePositiveIntEnv(
  name: string,
  raw: string | undefined,
  fallback: number,
  logger: Pick<Console, "warn">
): number {
  if (raw === undefined) {
    return fallback;
  }
  const parsed = Number(raw);
  if (Number.isFinite(parsed) && parsed > 0) {
    return parsed;
  }
  logger.warn(
    `⚠️  Ignoring invalid ${name}="${raw}" (want a positive number of ms); using ${fallback}ms.`
  );
  return fallback;
}

const TARGET_USER_TRIGGERS_SQL = `SELECT c.relname AS "tableName", t.tgname AS "triggerName", t.tgenabled AS "enabled"
   FROM pg_catalog.pg_trigger t
   JOIN pg_catalog.pg_class c ON c.oid = t.tgrelid
   WHERE c.relnamespace = to_regnamespace($1)
     AND c.relkind = 'r'
     AND NOT t.tgisinternal
     AND t.tgenabled <> 'D'
   ORDER BY c.relname, t.tgname`;

const TRIGGER_ENABLE_CLAUSE = {
  O: "ENABLE TRIGGER",
  A: "ENABLE ALWAYS TRIGGER",
  R: "ENABLE REPLICA TRIGGER",
} as const;

export type UserTrigger = {
  tableName: string;
  triggerName: string;
  enabled: keyof typeof TRIGGER_ENABLE_CLAUSE;
};

export async function disableUserTriggers(
  client: pg.Client,
  schema: string
): Promise<UserTrigger[]> {
  const { rows } = await client.query(TARGET_USER_TRIGGERS_SQL, [schema]);
  const triggers = rows as UserTrigger[];
  for (const { tableName, triggerName } of triggers) {
    await client.query(
      `ALTER TABLE ${quoteIdentifier(schema)}.${quoteIdentifier(tableName)} DISABLE TRIGGER ${quoteIdentifier(triggerName)}`
    );
  }
  return triggers;
}

export async function restoreUserTriggers(
  client: pg.Client,
  schema: string,
  triggers: UserTrigger[]
): Promise<void> {
  for (const { tableName, triggerName, enabled } of triggers) {
    await client.query(
      `ALTER TABLE ${quoteIdentifier(schema)}.${quoteIdentifier(tableName)} ${TRIGGER_ENABLE_CLAUSE[enabled]} ${quoteIdentifier(triggerName)}`
    );
  }
}

export class CloneFailedError extends Error {
  readonly code: string | undefined;

  constructor(schema: string, cause: unknown) {
    super(
      `The data clone from public into ${schema} failed (ISS-11785): ${
        cause instanceof Error ? cause.message : String(cause)
      }`,
      { cause }
    );
    this.name = "CloneFailedError";
    this.code =
      typeof cause === "object" &&
      cause !== null &&
      "code" in cause &&
      typeof cause.code === "string"
        ? cause.code
        : undefined;
  }
}

export function cloneFailureCodeOf(error: unknown): string | null {
  return error instanceof CloneFailedError ? (error.code ?? null) : null;
}

export async function withDeferredTargetConstraints(
  client: pg.Client,
  schema: string,
  body: () => Promise<void>
): Promise<void> {
  const quoted = quoteIdentifier(schema);
  const { rows: targetFks } = await client.query(
    `SELECT table_rel.relname AS table_name, con.conname AS constraint_name
     FROM pg_catalog.pg_constraint con
     JOIN pg_catalog.pg_class table_rel ON table_rel.oid = con.conrelid
     WHERE con.contype = 'f'
       AND table_rel.relnamespace = to_regnamespace($1)
       AND NOT con.condeferrable
     ORDER BY table_rel.relname, con.conname`,
    [schema]
  );
  for (const { table_name, constraint_name } of targetFks as {
    table_name: string;
    constraint_name: string;
  }[]) {
    await client.query(
      `ALTER TABLE ${quoted}.${quoteIdentifier(table_name)} ALTER CONSTRAINT ${quoteIdentifier(constraint_name)} DEFERRABLE INITIALLY IMMEDIATE`
    );
  }
  await client.query("SET CONSTRAINTS ALL DEFERRED");
  const userTriggers = await disableUserTriggers(client, schema);

  await body();

  for (const { constraint_name } of targetFks as {
    constraint_name: string;
  }[]) {
    await client.query(
      `SET CONSTRAINTS ${quoted}.${quoteIdentifier(constraint_name)} IMMEDIATE`
    );
  }
  await client.query("SET CONSTRAINTS ALL IMMEDIATE");
  for (const { table_name, constraint_name } of targetFks as {
    table_name: string;
    constraint_name: string;
  }[]) {
    await client.query(
      `ALTER TABLE ${quoted}.${quoteIdentifier(table_name)} ALTER CONSTRAINT ${quoteIdentifier(constraint_name)} NOT DEFERRABLE`
    );
  }
  await restoreUserTriggers(client, schema, userTriggers);
}

export const CLONE_BEGIN_SQL = "BEGIN ISOLATION LEVEL REPEATABLE READ";
