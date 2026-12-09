import { readdirSync } from "node:fs";
import {
  createSqlClient,
  defaultMigrationsDir,
  endQuietly,
  MigrationRowSchema,
  quoteIdentifier,
  type SqlClient,
} from "./db-utils";
import { PREVIEW_SKIPPABLE_CONCURRENT_INDEX_MIGRATIONS } from "./preview-heavy-migrations";
import { isPreviewSchema } from "./preview-schema";

type PreviewAtHeadLogger = {
  log: (message: string) => void;
  warn: (message: string) => void;
};

export type PreviewAtHeadDeps = {
  createClient?: (databaseUrl: string) => SqlClient;
  listMigrationDirs?: () => string[];
  logger?: PreviewAtHeadLogger;
};

export function previewPendingMigrations(
  allMigrationDirs: readonly string[],
  appliedMigrationNames: ReadonlySet<string>,
  prestampSkippable: ReadonlySet<string>
): string[] {
  return allMigrationDirs.filter(
    (name) => !(appliedMigrationNames.has(name) || prestampSkippable.has(name))
  );
}

export function defaultListMigrationDirs(
  migrationsDir: string = defaultMigrationsDir()
): string[] {
  return readdirSync(migrationsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name);
}

type MigrationState = {
  applied: Set<string>;
  hasUnresolved: boolean;
};

function parseMigrationState(result: unknown): MigrationState {
  const applied = new Set<string>();
  const rows = (result as { rows?: unknown } | null)?.rows;
  if (!Array.isArray(rows)) {
    return { applied, hasUnresolved: true };
  }

  let hasUnresolved = false;
  for (const raw of rows) {
    const parsed = MigrationRowSchema.safeParse(raw);
    if (!parsed.success) {
      hasUnresolved = true;
      continue;
    }
    const row = parsed.data;
    if (row.rolled_back_at !== null) {
      continue;
    }
    if (row.finished_at === null) {
      hasUnresolved = true;
      continue;
    }
    applied.add(row.migration_name);
  }
  return { applied, hasUnresolved };
}

export async function probePreviewSchemaAtHead(
  databaseUrl: string,
  schema: string | null,
  deps: PreviewAtHeadDeps = {}
): Promise<boolean> {
  if (!(schema && isPreviewSchema(schema))) {
    return false;
  }

  const logger = deps.logger ?? { log: console.log, warn: console.warn };
  const listMigrationDirs = deps.listMigrationDirs ?? defaultListMigrationDirs;
  const createClient = deps.createClient ?? createSqlClient;
  const qualifiedTable = `${quoteIdentifier(schema)}."_prisma_migrations"`;

  let client: SqlClient | null = null;
  try {
    const allMigrationDirs = listMigrationDirs();
    if (allMigrationDirs.length === 0) {
      return false;
    }

    client = createClient(databaseUrl);
    await client.connect();
    const result = await client.query(
      `SELECT "migration_name", "finished_at", "rolled_back_at" FROM ${qualifiedTable}`
    );

    const { applied, hasUnresolved } = parseMigrationState(result);
    if (hasUnresolved) {
      return false;
    }

    const pending = previewPendingMigrations(
      allMigrationDirs,
      applied,
      new Set(PREVIEW_SKIPPABLE_CONCURRENT_INDEX_MIGRATIONS)
    );
    return pending.length === 0;
  } catch (error) {
    logger.warn(
      `⚠️ At-head probe for ${schema} failed (running normal gated migrate): ${
        error instanceof Error ? error.message : String(error)
      }`
    );
    return false;
  } finally {
    await endQuietly(client);
  }
}
