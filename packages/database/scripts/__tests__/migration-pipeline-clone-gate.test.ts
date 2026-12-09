import { describe, expect, it, vi } from "vitest";
import type { SqlClient } from "../db-utils";
import { recoverMigrateDeployFailure } from "../migrate-deploy-recovery";
import { MigrateGateOutcome } from "../migrate-telemetry";
import {
  applyMigrationsToSchema,
  type MigrationPipelineDeps,
  runMigrationPipeline,
} from "../migration-pipeline";
import {
  type PrestampDeps,
  prestampSkippableMigrationsViaSql,
  TABLES_WITHOUT_MIGRATION_HISTORY_SQL,
} from "../preview-prestamp";

const PREVIEW_SCHEMA = "preview_feature_branch_abc123";
const BASE_URL =
  "postgresql://user:stale@db.example.com:5432/cl?sslmode=require";
const REFRESHED_URL =
  "postgresql://user:fresh@db.example.com:5432/cl?sslmode=require";
const FEATURE_REF = "feat/iss-5285-clone";

function makeDeps(
  overrides: Partial<MigrationPipelineDeps> = {}
): MigrationPipelineDeps {
  return {
    ensureSchemaExists: vi.fn(() => Promise.resolve(true)),
    upsertSchemaRegistry: vi.fn(() => Promise.resolve()),
    probePreviewSchemaAtHead: vi.fn(() => Promise.resolve(false)),
    withMigrationSerializeLock: vi.fn((opts, fn) => {
      opts.onOutcome?.(MigrateGateOutcome.Acquired, 1);
      return fn();
    }),
    prestampSkippableMigrationsViaSql: vi.fn(() => Promise.resolve()),
    replayPendingMigrationsViaSql: vi.fn(() => Promise.resolve(true)),
    plainBuildPreviewConcurrentIndexes: vi.fn(() => Promise.resolve()),
    sweepInvalidIndexes: vi.fn(() => Promise.resolve([])),
    runMigrate: vi.fn(() => Promise.resolve(false)),
    cloneDataFromPublic: vi.fn(() => Promise.resolve()),
    dropSchema: vi.fn(() => Promise.resolve()),
    runPreviewSeed: vi.fn(),
    readVibeEnvironmentMarker: vi.fn(() => Promise.resolve(null)),
    writeVibeEnvironmentMarker: vi.fn(() => Promise.resolve()),
    readIncompletePreviewBuild: vi.fn(() => Promise.resolve(false)),
    clearIncompletePreviewBuild: vi.fn(() => Promise.resolve()),
    withRetry: vi.fn((fn: () => Promise<void>) => fn()),
    assertMigrateRoleOwnsSchema: vi.fn(() => Promise.resolve()),
    ...overrides,
  };
}

describe("post-clone URL refresh (ISS-5285)", () => {
  it("hands the REFRESHED url to the fail-closed index build", async () => {
    const deps = makeDeps({
      refreshDatabaseUrl: vi.fn(() => Promise.resolve(REFRESHED_URL)),
    });

    await applyMigrationsToSchema(
      BASE_URL,
      PREVIEW_SCHEMA,
      FEATURE_REF,
      { isNew: true },
      deps
    );

    expect(deps.plainBuildPreviewConcurrentIndexes).toHaveBeenCalledWith(
      REFRESHED_URL,
      PREVIEW_SCHEMA,
      expect.anything()
    );
    expect(deps.cloneDataFromPublic).toHaveBeenCalledWith(
      BASE_URL,
      PREVIEW_SCHEMA
    );
  });

  it("hands the REFRESHED url to the seed", async () => {
    const deps = makeDeps({
      refreshDatabaseUrl: vi.fn(() => Promise.resolve(REFRESHED_URL)),
    });

    await runMigrationPipeline(BASE_URL, PREVIEW_SCHEMA, FEATURE_REF, deps);

    expect(deps.runPreviewSeed).toHaveBeenCalledWith(
      REFRESHED_URL,
      PREVIEW_SCHEMA
    );
  });

  it("threads the ORIGINAL url unchanged when no refresh is configured", async () => {
    const deps = makeDeps();

    await runMigrationPipeline(BASE_URL, PREVIEW_SCHEMA, FEATURE_REF, deps);

    expect(deps.plainBuildPreviewConcurrentIndexes).toHaveBeenCalledWith(
      BASE_URL,
      PREVIEW_SCHEMA,
      expect.anything()
    );
    expect(deps.runPreviewSeed).toHaveBeenCalledWith(BASE_URL, PREVIEW_SCHEMA);
  });

  it("falls back to the original url when the refresh throws, without masking the downstream error", async () => {
    const downstream = new Error("index build failed for its own reasons");
    const deps = makeDeps({
      refreshDatabaseUrl: vi.fn(() => Promise.reject(new Error("sts down"))),
      plainBuildPreviewConcurrentIndexes: vi.fn(() =>
        Promise.reject(downstream)
      ),
    });

    await expect(
      applyMigrationsToSchema(
        BASE_URL,
        PREVIEW_SCHEMA,
        FEATURE_REF,
        { isNew: true },
        deps
      )
    ).rejects.toThrow("index build failed for its own reasons");

    expect(deps.plainBuildPreviewConcurrentIndexes).toHaveBeenCalledWith(
      BASE_URL,
      PREVIEW_SCHEMA,
      expect.anything()
    );
  });

  it("still falls back when the refresh rejects with a non-Error", async () => {
    const deps = makeDeps({
      refreshDatabaseUrl: vi.fn(() => Promise.reject("sts down")),
    });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    await applyMigrationsToSchema(
      BASE_URL,
      PREVIEW_SCHEMA,
      FEATURE_REF,
      { isNew: true },
      deps
    );

    expect(warn).toHaveBeenCalledWith(expect.stringContaining("sts down"));
    expect(deps.plainBuildPreviewConcurrentIndexes).toHaveBeenCalledWith(
      BASE_URL,
      PREVIEW_SCHEMA,
      expect.anything()
    );
    warn.mockRestore();
  });
});

const STALE_TABLE = "scratch";
const MIGRATIONS_TABLE = "_prisma_migrations";

function makeFakeSchema(initialTables: string[]) {
  const tables = new Set(initialTables);
  const hasOtherTables = () =>
    [...tables].some((name) => name !== MIGRATIONS_TABLE);

  const client: SqlClient = {
    connect: () => Promise.resolve(),
    end: () => Promise.resolve(),
    query: (text: string) => {
      if (text === TABLES_WITHOUT_MIGRATION_HISTORY_SQL) {
        return Promise.resolve({
          rows: [
            { unbaselined: hasOtherTables() && !tables.has(MIGRATIONS_TABLE) },
          ],
        });
      }
      if (text.includes("CREATE TABLE IF NOT EXISTS")) {
        tables.add(MIGRATIONS_TABLE);
        return Promise.resolve({ rowCount: 0 });
      }
      return Promise.resolve({ rowCount: 1 });
    },
  };

  return { tables, hasOtherTables, client };
}

function makeStalePreviewWiring(state: ReturnType<typeof makeFakeSchema>) {
  const resetSchema = vi.fn(() => {
    state.tables.clear();
    return Promise.resolve();
  });

  const prestamp = (
    databaseUrl: string,
    schema: string | null,
    opts?: Pick<PrestampDeps, "freshSchema">
  ) =>
    prestampSkippableMigrationsViaSql(databaseUrl, schema, {
      ...opts,
      createClient: () => state.client,
      readMigrationSql: (name) => `-- ${name}\n`,
      logger: { log: () => undefined, warn: () => undefined },
    });

  const recoveryPrestamp = (databaseUrl: string, schema: string | null) =>
    prestamp(databaseUrl, schema, { freshSchema: true });

  const fakeDeploy = () => {
    if (state.hasOtherTables() && !state.tables.has(MIGRATIONS_TABLE)) {
      return Promise.reject(
        new Error("Error: P3005\n\nThe database schema is not empty.")
      );
    }
    state.tables.add(MIGRATIONS_TABLE);
    return Promise.resolve();
  };

  const runMigrate = (
    databaseUrl: string,
    schema: string | null,
    branch: string | undefined
  ) =>
    fakeDeploy().then(
      () => false,
      (error: unknown) =>
        recoverMigrateDeployFailure(
          { databaseUrl, schema, branch, error },
          {
            runMigrateDeploy: fakeDeploy,
            resolveFailedMigration: () => Promise.resolve(),
            resetSchema,
            upsertSchemaRegistry: () => Promise.resolve(),
            prestampSkippableMigrations: recoveryPrestamp,
          }
        )
    );

  return { resetSchema, prestamp, recoveryPrestamp, runMigrate };
}

describe("stale preview schema is reset and re-cloned (ISS-6466)", () => {
  it("clones an EXISTING preview schema that holds tables but no migration history", async () => {
    const state = makeFakeSchema([STALE_TABLE]);
    const wiring = makeStalePreviewWiring(state);
    const deps = makeDeps({
      prestampSkippableMigrationsViaSql: wiring.prestamp,
      runMigrate: wiring.runMigrate,
    });

    expect(state.tables.has(MIGRATIONS_TABLE)).toBe(false);
    expect(state.hasOtherTables()).toBe(true);

    const result = await applyMigrationsToSchema(
      BASE_URL,
      PREVIEW_SCHEMA,
      FEATURE_REF,
      { isNew: false },
      deps
    );

    expect(wiring.resetSchema).toHaveBeenCalledTimes(1);
    expect(result.didReset).toBe(true);
    expect(deps.cloneDataFromPublic).toHaveBeenCalledWith(
      BASE_URL,
      PREVIEW_SCHEMA
    );
  });

  it("leaves a genuinely migrated preview alone: no reset, no re-clone", async () => {
    const state = makeFakeSchema([STALE_TABLE, MIGRATIONS_TABLE]);
    const wiring = makeStalePreviewWiring(state);
    const deps = makeDeps({
      prestampSkippableMigrationsViaSql: wiring.prestamp,
      runMigrate: wiring.runMigrate,
    });

    const result = await applyMigrationsToSchema(
      BASE_URL,
      PREVIEW_SCHEMA,
      FEATURE_REF,
      { isNew: false },
      deps
    );

    expect(wiring.resetSchema).not.toHaveBeenCalled();
    expect(result.didReset).toBe(false);
    expect(deps.cloneDataFromPublic).not.toHaveBeenCalled();
  });
});
