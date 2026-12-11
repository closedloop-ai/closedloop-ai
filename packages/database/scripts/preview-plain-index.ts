import {
  CREATE_INDEX_HEAD_REGEX,
  clampTimeoutMs,
  createSqlClient,
  readMigrationSql as defaultReadMigrationSql,
  endQuietly,
  quoteIdentifier,
  type SqlClient,
  stripConcurrentlyKeyword,
} from "./db-utils";
import { defaultListMigrationDirs } from "./preview-at-head";
import { PREVIEW_PLAIN_BUILD_CONCURRENT_INDEX_MIGRATIONS } from "./preview-heavy-migrations";
import { isPreviewSchema } from "./preview-schema";

const SQL_LINE_COMMENT_REGEX = /--[^\n]*/g;
const SQL_BLOCK_COMMENT_REGEX = /\/\*[\s\S]*?\*\//g;
const CONCURRENT_INDEX_STATEMENT_REGEX =
  /^create\s+(?:unique\s+)?index\s+concurrently\b/i;
const CONCURRENT_UNIQUE_INDEX_STATEMENT_REGEX =
  /^create\s+unique\s+index\s+concurrently\b/i;
const CONCURRENT_INDEX_NAME_REGEX =
  /^create\s+(?:unique\s+)?index\s+concurrently\s+(?:if\s+not\s+exists\s+)?"([^"]+)"/i;
const IF_NOT_EXISTS_REGEX = /\bif\s+not\s+exists\b/i;
const QUOTED_IDENTIFIER_REGEX = /"([^"]+)"/g;
const ON_TABLE_REGEX = /\son\s+"([^"]+)"/i;
const DROP_TABLE_REGEX = /\bdrop\s+table\s+(?:if\s+exists\s+)?([^;]+)/gi;
const DROP_TABLE_OPTION_REGEX = /\s+(?:cascade|restrict)\s*$/i;
const SCHEMA_QUALIFIER_REGEX = /^.*\./;
const INDEXDEF_COLUMNS_REGEX = /using\s+\w+\s*\(([^)]*)\)/i;
const COLUMN_LEADING_TOKEN_REGEX = /\s+/;

type PlainIndexLogger = {
  log: (message: string) => void;
  warn: (message: string) => void;
};

export type PlainIndexDeps = {
  createClient?: (databaseUrl: string) => SqlClient;
  readMigrationSql?: (migrationName: string) => string;
  listMigrationDirs?: () => string[];
  logger?: PlainIndexLogger;
  budgetMs?: number;
};

export type PlainIndexBuild = {
  name: string;
  sql: string;
  unique: boolean;
  table: string;
  columns: string[];
};

type IndexValidityRow = {
  name: string;
  valid: boolean;
  ready: boolean;
  unique: boolean;
  def: string;
};

export function parsePlainIndexBuilds(sql: string): PlainIndexBuild[] {
  const builds: PlainIndexBuild[] = [];
  for (const fragment of stripSqlComments(sql).split(";")) {
    const statement = fragment.trim();
    if (statement.length === 0) {
      continue;
    }
    if (!CONCURRENT_INDEX_STATEMENT_REGEX.test(statement)) {
      throw new Error(
        `preview-plain-index: a plain-build migration may contain only CREATE [UNIQUE] INDEX CONCURRENTLY statements; got: ${statement.slice(0, 80)}`
      );
    }
    const nameMatch = statement.match(CONCURRENT_INDEX_NAME_REGEX);
    if (!nameMatch) {
      throw new Error(
        `preview-plain-index: cannot parse index name from statement: ${statement.slice(0, 80)}`
      );
    }
    const plainNoConcurrently = stripConcurrentlyKeyword(statement);
    const plain = IF_NOT_EXISTS_REGEX.test(plainNoConcurrently)
      ? plainNoConcurrently
      : plainNoConcurrently.replace(
          CREATE_INDEX_HEAD_REGEX,
          "$1 IF NOT EXISTS "
        );
    const identifiers = [...statement.matchAll(QUOTED_IDENTIFIER_REGEX)].map(
      (m) => m[1]
    );
    const table = statement.match(ON_TABLE_REGEX)?.[1];
    if (!table) {
      throw new Error(
        `preview-plain-index: cannot parse a quoted table name from statement: ${statement.slice(0, 80)}`
      );
    }
    builds.push({
      name: nameMatch[1],
      sql: plain,
      unique: CONCURRENT_UNIQUE_INDEX_STATEMENT_REGEX.test(statement),
      table,
      columns: identifiers.slice(2),
    });
  }
  return builds;
}

function parseIndexValidityRows(
  result: unknown
): Map<string, IndexValidityRow> {
  const rows = (result as { rows?: IndexValidityRow[] } | null)?.rows ?? [];
  const byName = new Map<string, IndexValidityRow>();
  for (const row of rows) {
    if (typeof row.name === "string") {
      byName.set(row.name, row);
    }
  }
  return byName;
}

const PLAIN_INDEX_LOCK_NAMESPACE = 72_707_370;

const PLAIN_INDEX_LOCK_TIMEOUT_MS = 30_000;
const PLAIN_INDEX_STATEMENT_TIMEOUT_MS = 120_000;

const INDEX_VALIDITY_SQL = `SELECT c.relname AS name, i.indisvalid AS valid, i.indisready AS ready, i.indisunique AS "unique", pg_get_indexdef(i.indexrelid) AS def
  FROM pg_index i
  JOIN pg_class c ON c.oid = i.indexrelid
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = $1 AND c.relname = ANY($2::text[])`;

function indexKeyColumns(def: string): string[] {
  const match = def.match(INDEXDEF_COLUMNS_REGEX);
  if (!match) {
    return [];
  }
  return match[1]
    .split(",")
    .map((item) => item.trim().split(COLUMN_LEADING_TOKEN_REGEX)[0])
    .filter((token) => token.length > 0);
}

function indexDefinitionMatches(
  build: PlainIndexBuild,
  row: IndexValidityRow
): boolean {
  if (build.unique !== row.unique) {
    return false;
  }
  const actual = new Set(indexKeyColumns(row.def));
  return build.columns.every((column) => actual.has(column));
}

async function dropUnusablePreviewIndexes(
  client: SqlClient,
  schema: string,
  builds: PlainIndexBuild[]
): Promise<void> {
  const existing = parseIndexValidityRows(
    await client.query(INDEX_VALIDITY_SQL, [schema, builds.map((b) => b.name)])
  );
  for (const build of builds) {
    const row = existing.get(build.name);
    if (
      row &&
      !(row.valid && row.ready && indexDefinitionMatches(build, row))
    ) {
      await client.query(
        `DROP INDEX IF EXISTS ${quoteIdentifier(schema)}.${quoteIdentifier(build.name)}`
      );
    }
  }
}

function collectIndexProblems(
  builds: PlainIndexBuild[],
  byName: Map<string, IndexValidityRow>
): string[] {
  const problems: string[] = [];
  for (const build of builds) {
    const row = byName.get(build.name);
    if (!row) {
      problems.push(`${build.name} (missing)`);
    } else if (!row.valid) {
      problems.push(`${build.name} (invalid)`);
    } else if (!row.ready) {
      problems.push(`${build.name} (not ready)`);
    } else if (build.unique && !row.unique) {
      problems.push(`${build.name} (not unique)`);
    } else if (!indexDefinitionMatches(build, row)) {
      problems.push(`${build.name} (definition mismatch)`);
    }
  }
  return problems;
}

export async function plainBuildPreviewConcurrentIndexes(
  databaseUrl: string,
  schema: string | null,
  deps: PlainIndexDeps = {}
): Promise<void> {
  if (!(schema && isPreviewSchema(schema))) {
    return;
  }

  const createClient = deps.createClient ?? createSqlClient;
  const readMigrationSql = deps.readMigrationSql ?? defaultReadMigrationSql;
  const listMigrationDirs = deps.listMigrationDirs ?? defaultListMigrationDirs;
  const logger = deps.logger ?? { log: console.log, warn: console.warn };

  const declared = PREVIEW_PLAIN_BUILD_CONCURRENT_INDEX_MIGRATIONS.map(
    (migrationName) => ({
      migrationName,
      builds: parsePlainIndexBuilds(readMigrationSql(migrationName)),
    })
  );
  if (declared.every((d) => d.builds.length === 0)) {
    return;
  }
  const builds = withoutDroppedTables(
    declared,
    listMigrationDirs(),
    readMigrationSql,
    (message) => logger.log(`${message} (ISS-12752, ${schema})`)
  );
  if (builds.length === 0) {
    return;
  }
  const expectedNames = builds.map((b) => b.name);

  let client: SqlClient | null = null;
  try {
    client = createClient(databaseUrl);
    await client.connect();
    await client.query(`SET search_path TO ${quoteIdentifier(schema)}`);
    const lockTimeoutMs = clampTimeoutMs(
      PLAIN_INDEX_LOCK_TIMEOUT_MS,
      deps.budgetMs
    );
    const statementTimeoutMs = clampTimeoutMs(
      PLAIN_INDEX_STATEMENT_TIMEOUT_MS,
      deps.budgetMs
    );
    await client.query(`SET lock_timeout = '${lockTimeoutMs}ms'`);
    await client.query(`SET statement_timeout = '${statementTimeoutMs}ms'`);
    await client.query("SELECT pg_advisory_lock($1, hashtext($2))", [
      PLAIN_INDEX_LOCK_NAMESPACE,
      schema,
    ]);
    await dropUnusablePreviewIndexes(client, schema, builds);
    for (const build of builds) {
      await client.query(build.sql);
    }
    const byName = parseIndexValidityRows(
      await client.query(INDEX_VALIDITY_SQL, [schema, expectedNames])
    );
    const problems = collectIndexProblems(builds, byName);
    if (problems.length > 0) {
      throw new Error(
        `preview-plain-index: index(es) not usable on ${schema} after plain build: ${problems.join(", ")}`
      );
    }
    logger.log(
      `↪ Plain-built ${expectedNames.length} preview index(es) on ${schema} (CONCURRENTLY stripped, ISS-4437): ${expectedNames.join(", ")}`
    );
  } finally {
    await endQuietly(client);
  }
}

function stripSqlComments(sql: string): string {
  return sql
    .replace(SQL_BLOCK_COMMENT_REGEX, " ")
    .replace(SQL_LINE_COMMENT_REGEX, " ");
}

function droppedTables(sql: string): string[] {
  return [...stripSqlComments(sql).matchAll(DROP_TABLE_REGEX)].flatMap(
    (match) =>
      match[1]
        .replace(DROP_TABLE_OPTION_REGEX, "")
        .split(",")
        .map((item) =>
          item.trim().replace(SCHEMA_QUALIFIER_REGEX, "").replaceAll('"', "")
        )
  );
}

function withoutDroppedTables(
  declared: { migrationName: string; builds: PlainIndexBuild[] }[],
  migrationDirs: string[],
  readMigrationSql: (migrationName: string) => string,
  log: (message: string) => void
): PlainIndexBuild[] {
  const earliest = declared.map((d) => d.migrationName).sort()[0];
  const lastDropByTable = new Map<string, string>();
  for (const name of migrationDirs.filter((dir) => dir > earliest).sort()) {
    for (const table of droppedTables(readMigrationSql(name))) {
      lastDropByTable.set(table, name);
    }
  }
  const kept: PlainIndexBuild[] = [];
  for (const { migrationName, builds } of declared) {
    for (const build of builds) {
      const droppedBy = lastDropByTable.get(build.table);
      if (droppedBy !== undefined && droppedBy > migrationName) {
        log(
          `↪ Skipped plain build of ${build.name}: ${droppedBy} drops table ${build.table}`
        );
      } else {
        kept.push(build);
      }
    }
  }
  return kept;
}
