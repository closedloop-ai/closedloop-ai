import { normalizeExplicitSchemaName } from "../schema-utils";
import { createSqlClient, endQuietly, type SqlClient } from "./db-utils";
import {
  SerializeLockContendedError,
  withMigrationSerializeLock,
} from "./migration-lock";
import {
  applyMigrationsToSchema,
  type MigrationPipelineDeps,
  runMigrateWithRetry,
} from "./migration-pipeline";
import { withPreviewBuildLock } from "./preview-clone-first";
import { isPreviewSchema } from "./preview-schema";
import { runPreviewSeed } from "./preview-seed";
import { readVibeEnvironmentMarker } from "./vibe-environment";

export const DEFAULT_PREVIEW_MIGRATOR_BUDGET_MS = 180_000;

const ENUM_SQL_WITH_REGISTRY = String.raw`
  SELECT n.nspname AS schema_name, r.branch AS branch
  FROM pg_namespace n
  LEFT JOIN preview_schemas r ON r.schema_name = n.nspname
  WHERE n.nspname LIKE 'preview\_%' ESCAPE '\'
  ORDER BY r.last_seen_at DESC NULLS LAST, n.nspname
`;

const ENUM_SQL_PLAIN = String.raw`
  SELECT nspname AS schema_name
  FROM pg_namespace
  WHERE nspname LIKE 'preview\_%' ESCAPE '\'
  ORDER BY nspname
`;

const UNDEFINED_TABLE_SQLSTATE = "42P01";

type MigratorLogger = {
  log: (message: string) => void;
  warn: (message: string) => void;
};

export type MigratePreviewsSummary = {
  discovered: number;
  succeeded: number;
  skippedContended: number;
  skippedBudget: number;
  failed: number;
};

export type PreviewSchemaEntry = {
  schemaName: string;
  branch: string | undefined;
};

export type MigrateAllPreviewsDeps = {
  enumeratePreviewSchemas?: (
    baseDatabaseUrl: string
  ) => Promise<PreviewSchemaEntry[]>;
  applyToSchema?: (
    databaseUrl: string,
    schema: string,
    remainingBudgetMs: number,
    refreshDatabaseUrl: () => Promise<string>,
    branch: string | undefined
  ) => Promise<{ didReset: boolean; vibeEnvironment?: boolean }>;
  runPreviewSeed?: (databaseUrl: string, schema: string) => void;
  now?: () => number;
  budgetMs?: number;
  logger?: MigratorLogger;
};

function extractSqlstate(error: unknown): string | undefined {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === "string" ? code : undefined;
}

function isWalkableSchemaName(name: string): boolean {
  return isPreviewSchema(name) && normalizeExplicitSchemaName(name) === name;
}

async function readSchemaRows(
  databaseUrl: string,
  sql: string,
  createClient: (databaseUrl: string) => SqlClient
): Promise<PreviewSchemaEntry[]> {
  const client = createClient(databaseUrl);
  try {
    await client.connect();
    const result = (await client.query(sql)) as { rows?: unknown };
    const rows = Array.isArray(result?.rows) ? result.rows : [];
    const entries: PreviewSchemaEntry[] = [];
    for (const row of rows) {
      const name = (row as { schema_name?: unknown }).schema_name;
      if (typeof name === "string" && isWalkableSchemaName(name)) {
        const branch = (row as { branch?: unknown }).branch;
        entries.push({
          schemaName: name,
          branch: typeof branch === "string" ? branch : undefined,
        });
      }
    }
    return entries;
  } finally {
    await endQuietly(client);
  }
}

export async function defaultEnumeratePreviewSchemas(
  baseDatabaseUrl: string,
  createClient: (databaseUrl: string) => SqlClient = createSqlClient
): Promise<PreviewSchemaEntry[]> {
  try {
    return await readSchemaRows(
      baseDatabaseUrl,
      ENUM_SQL_WITH_REGISTRY,
      createClient
    );
  } catch (error) {
    if (extractSqlstate(error) === UNDEFINED_TABLE_SQLSTATE) {
      return readSchemaRows(baseDatabaseUrl, ENUM_SQL_PLAIN, createClient);
    }
    throw error;
  }
}

function noopRecoveryUpsert(): Promise<void> {
  return Promise.resolve();
}

export function defaultApplyToSchema(
  databaseUrl: string,
  schema: string,
  remainingBudgetMs: number,
  refreshDatabaseUrl: () => Promise<string>,
  branch: string | undefined,
  overrides: Partial<MigrationPipelineDeps> = {}
): Promise<{ didReset: boolean; vibeEnvironment?: boolean }> {
  const readMarker =
    overrides.readVibeEnvironmentMarker ?? readVibeEnvironmentMarker;
  return withPreviewBuildLock(
    overrides.withMigrationSerializeLock ?? withMigrationSerializeLock,
    {
      databaseUrl,
      schema,
      branch,
      budgetMs: PREVIEW_BUILD_LOCK_WALK_WAIT_MS,
    },
    async () => {
      const vibeEnvironment = (await readMarker(databaseUrl, schema)) !== null;
      const applied = await applyMigrationsToSchema(
        databaseUrl,
        schema,
        branch,
        {
          isNew: false,
          serializeMode: "skip",
          serializeBudgetMs: Math.max(1, remainingBudgetMs),
          vibeEnvironment,
        },
        {
          runMigrate: (
            url,
            migrateSchema,
            migrateBranch,
            hooks,
            cli,
            previewReset
          ) =>
            runMigrateWithRetry(
              url,
              migrateSchema,
              migrateBranch,
              noopRecoveryUpsert,
              hooks,
              cli,
              previewReset
            ),
          refreshDatabaseUrl,
          ...overrides,
        }
      );
      return vibeEnvironment ? { ...applied, vibeEnvironment } : applied;
    }
  );
}

export async function migrateAllPreviewSchemas(
  baseDatabaseUrl: string,
  signDatabaseUrl: (schema: string) => Promise<string>,
  deps: MigrateAllPreviewsDeps = {}
): Promise<MigratePreviewsSummary> {
  const logger = deps.logger ?? console;
  const enumerate =
    deps.enumeratePreviewSchemas ?? defaultEnumeratePreviewSchemas;
  const applyToSchema = deps.applyToSchema ?? defaultApplyToSchema;
  const seed = deps.runPreviewSeed ?? runPreviewSeed;
  const now = deps.now ?? Date.now;
  const budgetMs = deps.budgetMs ?? DEFAULT_PREVIEW_MIGRATOR_BUDGET_MS;

  const summary: MigratePreviewsSummary = {
    discovered: 0,
    succeeded: 0,
    skippedContended: 0,
    skippedBudget: 0,
    failed: 0,
  };

  let schemas: PreviewSchemaEntry[];
  try {
    schemas = await enumerate(baseDatabaseUrl);
  } catch (error) {
    logger.warn(
      `⚠️ Preview migrator: enumeration failed (skipping walk): ${describe(error)}`
    );
    return summary;
  }

  summary.discovered = schemas.length;
  if (schemas.length === 0) {
    logger.log("↪ Preview migrator: no preview schemas to walk.");
    return summary;
  }
  logger.log(
    `↪ Preview migrator: walking ${schemas.length} preview schema(s) (admission deadline ${budgetMs}ms)...`
  );

  const start = now();
  for (let i = 0; i < schemas.length; i++) {
    const { schemaName: schema, branch } = schemas[i];
    const remainingBudgetMs = budgetMs - (now() - start);
    if (remainingBudgetMs <= 0) {
      summary.skippedBudget = schemas.length - i;
      logger.warn(
        `⚠️ Preview migrator: admission deadline reached, ${summary.skippedBudget} schema(s) left for self-heal.`
      );
      break;
    }

    const outcome = await migrateOneSchema(schema, branch, remainingBudgetMs, {
      signDatabaseUrl,
      applyToSchema,
      seed,
      logger,
    });
    if (outcome === "succeeded") {
      summary.succeeded++;
    } else if (outcome === "contended") {
      summary.skippedContended++;
    } else {
      summary.failed++;
    }
  }

  logger.log(
    `↪ Preview migrator done: ${summary.succeeded} ok, ${summary.skippedContended} contended, ${summary.skippedBudget} over-budget, ${summary.failed} failed (of ${summary.discovered}).`
  );
  return summary;
}

type SchemaOutcome = "succeeded" | "contended" | "failed";

type MigrateOneSchemaDeps = {
  signDatabaseUrl: (schema: string) => Promise<string>;
  applyToSchema: (
    databaseUrl: string,
    schema: string,
    remainingBudgetMs: number,
    refreshDatabaseUrl: () => Promise<string>,
    branch: string | undefined
  ) => Promise<{ didReset: boolean; vibeEnvironment?: boolean }>;
  seed: (databaseUrl: string, schema: string) => void;
  logger: MigratorLogger;
};

async function migrateOneSchema(
  schema: string,
  branch: string | undefined,
  remainingBudgetMs: number,
  deps: MigrateOneSchemaDeps
): Promise<SchemaOutcome> {
  let url: string;
  try {
    url = await deps.signDatabaseUrl(schema);
  } catch (error) {
    deps.logger.warn(
      `⚠️ Preview migrator: could not sign URL for ${schema} (skipping): ${describe(error)}`
    );
    return "failed";
  }

  const refreshDatabaseUrl = () => deps.signDatabaseUrl(schema);

  try {
    const { didReset, vibeEnvironment } = await deps.applyToSchema(
      url,
      schema,
      remainingBudgetMs,
      refreshDatabaseUrl,
      branch
    );
    if (didReset && !vibeEnvironment) {
      const seedUrl = await refreshDatabaseUrl().catch((error) => {
        deps.logger.warn(
          `⚠️ Preview migrator: could not re-sign URL for ${schema} seed, reusing the existing one: ${describe(error)}`
        );
        return url;
      });
      deps.seed(seedUrl, schema);
    }
    return "succeeded";
  } catch (error) {
    if (error instanceof SerializeLockContendedError) {
      deps.logger.warn(
        `⚠️ Preview migrator: serialize gate contended for ${schema}, skipping (self-heals on next deploy).`
      );
      return "contended";
    }
    deps.logger.warn(
      `⚠️ Preview migrator: ${schema} migrate failed (non-blocking): ${describe(error)}`
    );
    return "failed";
  }
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function resolvePreviewMigratorBudgetMs(
  env: NodeJS.ProcessEnv = process.env
): number {
  const raw = env.PREVIEW_MIGRATOR_BUDGET_MS;
  if (raw === undefined) {
    return DEFAULT_PREVIEW_MIGRATOR_BUDGET_MS;
  }
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0
    ? parsed
    : DEFAULT_PREVIEW_MIGRATOR_BUDGET_MS;
}

export function buildPreviewMigratorDeps(
  env: NodeJS.ProcessEnv = process.env
): MigrateAllPreviewsDeps {
  return { budgetMs: resolvePreviewMigratorBudgetMs(env) };
}

const PREVIEW_MIGRATOR_ENABLED_VALUES = new Set(["1", "true", "yes", "on"]);

export function isPreviewMigratorEnabled(
  env: NodeJS.ProcessEnv = process.env
): boolean {
  const raw = env.PREVIEW_MIGRATOR_ENABLED;
  return (
    raw !== undefined &&
    PREVIEW_MIGRATOR_ENABLED_VALUES.has(raw.trim().toLowerCase())
  );
}

const PREVIEW_BUILD_LOCK_WALK_WAIT_MS = 1000;
