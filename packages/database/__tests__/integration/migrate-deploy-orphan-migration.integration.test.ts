import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createSslClient, quoteIdentifier } from "../../scripts/db-utils";

const DATABASE_URL = process.env.DATABASE_URL;
const RUN_ID = randomUUID().replaceAll("-", "").slice(0, 12);
const DEPLOY_SCHEMA = `iss4603_migrate_deploy_orphan_it_${RUN_ID}`;
const DEV_SCHEMA = `iss4603_migrate_dev_orphan_it_${RUN_ID}`;

const FIRST = { name: "20260101000000_iss4603_first", table: "iss4603_first" };
const ORPHANED = {
  name: "20260102000000_iss4603_orphaned",
  table: "iss4603_orphaned",
};
const PENDING = {
  name: "20260103000000_iss4603_pending",
  table: "iss4603_pending",
};

const PRISMA_BIN = path.join(
  import.meta.dirname,
  "..",
  "..",
  "node_modules",
  ".bin",
  "prisma"
);

const PRISMA_TIMEOUT_MS = 90_000;

const DRIFT_MESSAGE =
  "applied to the database but absent from the migrations directory are";

const SCHEMA_PRISMA = 'datasource db {\n  provider = "postgresql"\n}\n';

const PRISMA_CONFIG_MJS = `import path from "node:path";

export default {
  schema: path.join(import.meta.dirname, "schema.prisma"),
  migrations: { path: path.join(import.meta.dirname, "migrations") },
  datasource: { url: process.env.DATABASE_URL },
};
`;

type Migration = { name: string; table: string };
type Project = { dir: string; config: string; migrationsDir: string };
type CliRun = { status: number | null; output: string };

function requireUrl(): string {
  if (!DATABASE_URL) {
    throw new Error("DATABASE_URL is required for this integration test");
  }
  return DATABASE_URL;
}

function withSchema(schema: string): string {
  const url = new URL(requireUrl());
  url.searchParams.set("schema", schema);
  return url.toString();
}

const createdProjects: Project[] = [];

function createProject(): Project {
  const dir = mkdtempSync(path.join(tmpdir(), "iss4603-"));
  const migrationsDir = path.join(dir, "migrations");
  writeFileSync(path.join(dir, "schema.prisma"), SCHEMA_PRISMA);
  writeFileSync(path.join(dir, "prisma.config.mjs"), PRISMA_CONFIG_MJS);
  const project = {
    dir,
    config: path.join(dir, "prisma.config.mjs"),
    migrationsDir,
  };
  createdProjects.push(project);
  for (const migration of [FIRST, ORPHANED, PENDING]) {
    writeMigration(project, migration);
  }
  return project;
}

function writeMigration(project: Project, migration: Migration): void {
  mkdirSync(path.join(project.migrationsDir, migration.name), {
    recursive: true,
  });
  writeFileSync(
    path.join(project.migrationsDir, migration.name, "migration.sql"),
    `CREATE TABLE "${migration.table}" (id integer PRIMARY KEY);\n`
  );
}

function removeMigration(project: Project, name: string): void {
  rmSync(path.join(project.migrationsDir, name), {
    recursive: true,
    force: true,
  });
}

function runPrisma(
  project: Project,
  schema: string,
  args: readonly string[]
): CliRun {
  const result = spawnSync(PRISMA_BIN, [...args, "--config", project.config], {
    cwd: project.dir,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    timeout: PRISMA_TIMEOUT_MS,
    env: { ...process.env, DATABASE_URL: withSchema(schema) },
  });
  const output = `${result.stdout ?? ""}${result.stderr ?? ""}`;
  if (result.error) {
    throw new Error(
      `prisma ${args.join(" ")} did not run to completion (${result.error.message}); output: ${output}`,
      { cause: result.error }
    );
  }
  return { status: result.status, output };
}

type PgClient = ReturnType<typeof createSslClient>;

async function withClient<T>(run: (client: PgClient) => Promise<T>) {
  const client = createSslClient(requireUrl());
  await client.connect();
  try {
    return await run(client);
  } finally {
    await client.end();
  }
}

async function columnValues(
  client: PgClient,
  column: string,
  text: string,
  values?: unknown[]
): Promise<string[]> {
  const { rows } = await client.query<Record<string, string>>(text, values);
  return rows.map((row) => row[column]);
}

async function createSchemas(): Promise<void> {
  await withClient(async (client) => {
    for (const schema of [DEPLOY_SCHEMA, DEV_SCHEMA]) {
      await client.query(`CREATE SCHEMA ${quoteIdentifier(schema)}`);
    }
  });
}

async function dropSchemas(): Promise<void> {
  await withClient(async (client) => {
    for (const schema of [DEPLOY_SCHEMA, DEV_SCHEMA]) {
      await client.query(
        `DROP SCHEMA IF EXISTS ${quoteIdentifier(schema)} CASCADE`
      );
    }
  });
}

async function appliedMigrationNames(schema: string): Promise<string[]> {
  return await withClient((client) =>
    columnValues(
      client,
      "migration_name",
      `SELECT migration_name FROM ${quoteIdentifier(schema)}."_prisma_migrations"
       WHERE finished_at IS NOT NULL ORDER BY migration_name`
    )
  );
}

async function tableNames(schema: string): Promise<string[]> {
  return await withClient((client) =>
    columnValues(
      client,
      "tablename",
      "SELECT tablename FROM pg_tables WHERE schemaname = $1 ORDER BY tablename",
      [schema]
    )
  );
}

function reachAppliedButLocallyAbsent(schema: string): Project {
  const project = createProject();
  removeMigration(project, PENDING.name);

  const seed = runPrisma(project, schema, ["migrate", "deploy"]);
  if (seed.status !== 0 || !seed.output.includes(ORPHANED.name)) {
    throw new Error(
      `seed deploy did not apply ${ORPHANED.name} (exit ${seed.status}): ${seed.output}`
    );
  }

  removeMigration(project, ORPHANED.name);
  writeMigration(project, PENDING);
  return project;
}

describe.skipIf(!DATABASE_URL)(
  "prisma migrate deploy with an applied-but-locally-absent migration (integration)",
  () => {
    beforeAll(async () => {
      await createSchemas();
    });

    afterAll(async () => {
      try {
        await dropSchemas();
      } finally {
        for (const project of createdProjects) {
          rmSync(project.dir, { recursive: true, force: true });
        }
      }
    });

    it("tolerates the orphan record and still applies the pending migration", async () => {
      const project = reachAppliedButLocallyAbsent(DEPLOY_SCHEMA);

      expect(await appliedMigrationNames(DEPLOY_SCHEMA)).toEqual([
        FIRST.name,
        ORPHANED.name,
      ]);
      expect(readdirSync(project.migrationsDir).sort()).toEqual([
        FIRST.name,
        PENDING.name,
      ]);

      const deploy = runPrisma(project, DEPLOY_SCHEMA, ["migrate", "deploy"]);

      expect(deploy.output).toContain(PENDING.name);
      expect(deploy.status).toBe(0);
      expect(await appliedMigrationNames(DEPLOY_SCHEMA)).toEqual([
        FIRST.name,
        ORPHANED.name,
        PENDING.name,
      ]);
      expect(await tableNames(DEPLOY_SCHEMA)).toEqual([
        "_prisma_migrations",
        FIRST.table,
        ORPHANED.table,
        PENDING.table,
      ]);
    });

    it("migrate dev diverges on the same state, which is the asymmetry the headers cite", async () => {
      const project = reachAppliedButLocallyAbsent(DEV_SCHEMA);

      const dev = runPrisma(project, DEV_SCHEMA, ["migrate", "dev"]);

      expect(dev.output).toContain(DRIFT_MESSAGE);
      expect(dev.output).toContain(ORPHANED.name);
      expect(dev.status).not.toBe(0);
      expect(await appliedMigrationNames(DEV_SCHEMA)).toEqual([
        FIRST.name,
        ORPHANED.name,
      ]);
    });
  }
);
