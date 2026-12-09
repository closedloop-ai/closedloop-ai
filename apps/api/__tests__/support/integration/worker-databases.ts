import path from "node:path";
import { vacuumOwnedTables } from "@repo/database/__tests__/test-helpers/planner-fixture";
import { config } from "dotenv";
import type { TestProject } from "vitest/node";
import { z } from "zod";
import {
  createDatabase,
  dropDatabase,
  listDatabases,
} from "@/__tests__/support/integration/migration-upgrade-harness";
import {
  asFixtureRawClient,
  fixtureDatabaseUrl,
  withFixtureClient,
} from "@/__tests__/utils/fixture-db";

declare module "vitest" {
  // biome-ignore lint/style/useConsistentTypeDefinitions: Vitest's ProvidedContext must be interface-merged; a type alias cannot augment it.
  export interface ProvidedContext {
    workerDatabaseNames: string[];
  }
}

const MAX_IDENTIFIER_BYTES = 63;
const cloneSuffixPattern = /^_(\d+)_w\d+$/;
const sourceInUseErrorSchema = z.object({ code: z.literal("55006") });
const processExistsErrorSchema = z.object({ code: z.literal("EPERM") });
// The tables autovacuum itself counts as due: dead tuples over
// `autovacuum_vacuum_threshold + autovacuum_vacuum_scale_factor * reltuples`,
// read from the server, with an unknown `reltuples` (-1) counted as 0 as
// autovacuum does. Per-table reloptions are not read: no table in the migrated
// schema sets either one (pg_class.reloptions, checked for ISS-15064).
const DUE_FOR_VACUUM_SQL = `
  SELECT format('%I', s.relname) AS "tableName"
    FROM pg_catalog.pg_stat_user_tables s
    JOIN pg_catalog.pg_class c ON c.oid = s.relid
   WHERE s.schemaname = current_schema()
     AND s.n_dead_tup > current_setting('autovacuum_vacuum_threshold')::float8
       + current_setting('autovacuum_vacuum_scale_factor')::float8
         * greatest(c.reltuples, 0)
   ORDER BY s.relname`;

export default async function setupWorkerDatabases(
  project: Pick<TestProject, "provide"> & {
    config: Pick<TestProject["config"], "maxWorkers">;
  }
): Promise<(() => Promise<void>) | undefined> {
  config({ path: path.resolve(import.meta.dirname, "../../../.env.local") });
  const databaseUrl = process.env.DATABASE_URL;
  const workers = project.config.maxWorkers;
  if (!databaseUrl || workers <= 1) {
    project.provide("workerDatabaseNames", []);
    return;
  }
  const baseDatabaseUrl = new URL(databaseUrl);
  const template = decodeURIComponent(baseDatabaseUrl.pathname.slice(1));
  const names = Array.from(
    { length: workers },
    (_, index) => `${template}_${process.pid}_w${index + 1}`
  );
  const tooLong = names.find(
    (name) => Buffer.byteLength(name) > MAX_IDENTIFIER_BYTES
  );
  if (tooLong) {
    throw new Error(
      `The per-worker database name "${tooLong}" is over Postgres' ${MAX_IDENTIFIER_BYTES}-byte identifier limit, so Postgres would truncate it onto "${template}" or another worker's clone. Point DATABASE_URL at a database with a shorter name.`
    );
  }
  await dropStaleClones(baseDatabaseUrl, template);
  project.provide("workerDatabaseNames", names);
  return async () => {
    for (const name of names) {
      await dropDatabase(baseDatabaseUrl, name);
    }
  };
}

export function pointAtWorkerDatabase(
  env: NodeJS.ProcessEnv,
  workerDatabaseNames: readonly string[],
  poolId: string | undefined
): void {
  const name = workerDatabaseName(workerDatabaseNames, poolId);
  if (!name) {
    return;
  }
  for (const key of ["DATABASE_URL", "MIGRATE_DATABASE_URL"] as const) {
    const value = env[key];
    if (value) {
      const url = new URL(value);
      url.pathname = `/${name}`;
      env[key] = url.toString();
    }
  }
}

export async function cloneWorkerDatabase(
  env: NodeJS.ProcessEnv,
  workerDatabaseNames: readonly string[],
  poolId: string | undefined
): Promise<void> {
  const name = workerDatabaseName(workerDatabaseNames, poolId);
  if (!name) {
    return;
  }
  const baseDatabaseUrl = new URL(env.DATABASE_URL ?? "");
  const source = decodeURIComponent(baseDatabaseUrl.pathname.slice(1));
  if ((await listDatabases(baseDatabaseUrl)).includes(name)) {
    return;
  }
  try {
    await createDatabase(baseDatabaseUrl, name, source);
  } catch (error) {
    if (sourceInUseErrorSchema.safeParse(error).success) {
      throw new Error(
        `test:integration clones "${source}" once per Vitest worker, and Postgres refused because other sessions are connected to "${source}". Stop what holds it open (pnpm dev, a psql session) or point DATABASE_URL at another database.`,
        { cause: error }
      );
    }
    throw error;
  }
}

function workerDatabaseName(
  workerDatabaseNames: readonly string[],
  poolId: string | undefined
): string | undefined {
  if (workerDatabaseNames.length === 0) {
    return;
  }
  const name = workerDatabaseNames[Number(poolId) - 1];
  if (!name) {
    throw new Error(
      `No per-worker database for VITEST_POOL_ID=${poolId}; the integration globalSetup named ${workerDatabaseNames.length}`
    );
  }
  return name;
}

async function dropStaleClones(
  baseDatabaseUrl: URL,
  template: string
): Promise<void> {
  for (const name of await listDatabases(baseDatabaseUrl)) {
    const pid = name.startsWith(template)
      ? cloneSuffixPattern.exec(name.slice(template.length))?.[1]
      : undefined;
    if (pid !== undefined && !isOtherLiveProcess(Number(pid))) {
      await dropDatabase(baseDatabaseUrl, name);
    }
  }
}

function isOtherLiveProcess(pid: number): boolean {
  if (pid === process.pid) {
    return false;
  }
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return processExistsErrorSchema.safeParse(error).success;
  }
}

/**
 * Ready worker `poolId`'s database for the file about to run: clone it on the
 * worker's first file, point both connections at it, then vacuum what the
 * worker's previous file left behind. The setup file's whole job, in order.
 * A one-worker run (`--no-file-parallelism`, as `test:coverage:integration`
 * passes) clones nothing, and its files share `DATABASE_URL`'s own database
 * one after another the same way, so that database is vacuumed too. Without a
 * database there is nothing to vacuum; the suites skip themselves.
 */
export async function prepareWorkerDatabase(
  env: NodeJS.ProcessEnv,
  workerDatabaseNames: readonly string[],
  poolId: string | undefined
): Promise<void> {
  await cloneWorkerDatabase(env, workerDatabaseNames, poolId);
  pointAtWorkerDatabase(env, workerDatabaseNames, poolId);
  if (fixtureDatabaseUrl(env)) {
    await vacuumWorkerDatabaseResidue(env);
  }
}

/**
 * ISS-15064. Vacuum and analyze the tables of the database `env` names that
 * autovacuum already counts as due, before the next file runs on it. It
 * connects with `env`, the environment the setup just pointed at the worker's
 * database, not with whatever `process.env` holds.
 *
 * A worker runs its files one after another on one database, so a file that
 * bulk-deletes leaves the next one its dead tuples and, once anything ANALYZEs
 * them (autovacuum, or the ISS-14320 trigger's in-transaction ANALYZE),
 * statistics of ~0 live rows over the bloated pages. Measured on postgres:16
 * after `notifications/query-plans.integration.test.ts` purged its 100,000
 * rows: `artifacts` held 100,001 dead tuples at `reltuples` 1 over 1,887
 * pages, and every foreign-key check into it planned a full scan of the
 * 1,432-page `artifacts_hierarchy_document_category_page_idx` (1,411 buffers a
 * row), so the next file's 1,000-row inserts took 1.5 to 2.1 s each instead of
 * ~20 ms and `read-budget.integration.test.ts` timed out at 31 s, alone on one
 * worker as well as in the 4-worker lane. Autovacuum (3 workers, a 1-minute
 * naptime, cost-delayed, shared by every clone) reached that table 2 min 15 s
 * after the purge. This VACUUM took 790 ms there and the same file then passed
 * in 10 s.
 *
 * The VACUUM is the purge's plain {@link vacuumOwnedTables}, which other
 * workers' open transactions cannot stop from removing the rows (why is on it).
 * Owner work under the ISS-5978 split, so it runs on the fixture connection.
 */
export function vacuumWorkerDatabaseResidue(
  env: NodeJS.ProcessEnv
): Promise<void> {
  return withFixtureClient(
    "the per-worker database vacuum",
    async (client) => {
      const due = await client.query<{ tableName: string }>(DUE_FOR_VACUUM_SQL);
      const tables = due.rows.map((row) => row.tableName);
      if (tables.length > 0) {
        await vacuumOwnedTables(
          asFixtureRawClient(client),
          tables,
          "The per-worker database vacuum"
        );
      }
    },
    env
  );
}
