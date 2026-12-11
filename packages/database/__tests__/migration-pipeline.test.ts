import { describe, expect, it, vi } from "vitest";
import { normalizePreviewSchemaName } from "../schema-utils";
import { defaultApplyToSchema } from "../scripts/migrate-all-previews";
import {
  PreviewResetMode,
  recoverMigrateDeployFailure,
} from "../scripts/migrate-deploy-recovery";
import { MigrateGateOutcome } from "../scripts/migrate-telemetry";
import {
  applyMigrationsToSchema,
  runMigrateWithRetry,
  runMigrationPipeline,
} from "../scripts/migration-pipeline";
import { prestampSkippableMigrationsViaSql } from "../scripts/preview-prestamp";
import { upsertSchemaRegistry } from "../scripts/preview-schema";
import { makePipelineDeps as makeDeps } from "./support/migration-pipeline.test-fixtures";

vi.mock("node:child_process", async () => {
  const { EventEmitter } = await import("node:events");
  const { PassThrough } = await import("node:stream");
  return {
    spawn: vi.fn(() => {
      const child = new EventEmitter() as InstanceType<typeof EventEmitter> & {
        stdout: InstanceType<typeof PassThrough>;
        stderr: InstanceType<typeof PassThrough>;
      };
      child.stdout = new PassThrough();
      child.stderr = new PassThrough();
      let drained = 0;
      const settle = () => {
        drained += 1;
        if (drained === 2) {
          child.emit("close", 1);
        }
      };
      child.stdout.on("end", settle);
      child.stderr.on("end", settle);
      setImmediate(() => {
        child.stdout.end("");
        child.stderr.end("");
      });
      return child;
    }),
  };
});
vi.mock("../scripts/migrate-deploy-recovery", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("../scripts/migrate-deploy-recovery")
  >()),
  recoverMigrateDeployFailure: vi.fn(() => Promise.resolve(false)),
}));
vi.mock("../scripts/preview-prestamp", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../scripts/preview-prestamp")>();
  return {
    ...actual,
    prestampSkippableMigrationsViaSql: vi.fn(
      actual.prestampSkippableMigrationsViaSql
    ),
  };
});

const PREVIEW_SCHEMA = "preview_my_branch_abc12345";
const TRANSIENT_BUILD_RE = /transient build failure/;
const OWNERSHIP_DRIFT_RE = /schema_ownership_drift/;
const MERGE_QUEUE_REF = "gh-readonly-queue/main/pr-4444-abc1234";
const CLONE_FAILED_RE = /The data clone from public into .* failed/;
const EXPLICIT_SCHEMA = "explicit_schema";

async function run(
  schema: string | null,
  deps: ReturnType<typeof makeDeps>
): Promise<void> {
  await runMigrationPipeline("postgres://x", schema, "some-branch", deps);
}

function serializeGateCalls(deps: ReturnType<typeof makeDeps>) {
  return deps.withMigrationSerializeLock.mock.calls.filter(
    ([gate]) => gate.lockKey === undefined
  );
}

describe("runMigrationPipeline at-head branch (FEA-3071)", () => {
  it("skips the gate, prestamp, migrate, and clone when the preview is at head", async () => {
    const deps = makeDeps({ isNew: false, atHead: true });
    await run(PREVIEW_SCHEMA, deps);

    expect(deps.probePreviewSchemaAtHead).toHaveBeenCalledTimes(1);
    expect(serializeGateCalls(deps)).toEqual([]);
    expect(deps.prestampSkippableMigrationsViaSql).not.toHaveBeenCalled();
    expect(deps.runMigrate).not.toHaveBeenCalled();
    expect(deps.cloneDataFromPublic).not.toHaveBeenCalled();
    expect(deps.plainBuildPreviewConcurrentIndexes).toHaveBeenCalledTimes(1);
    expect(deps.runPreviewSeed).toHaveBeenCalledTimes(1);
  });

  it("takes the normal gated path (prestamp + migrate) when the preview is behind", async () => {
    const deps = makeDeps({ isNew: false, atHead: false, reset: false });
    await run(PREVIEW_SCHEMA, deps);

    expect(serializeGateCalls(deps)).toHaveLength(1);
    expect(deps.prestampSkippableMigrationsViaSql).toHaveBeenCalledTimes(1);
    expect(deps.runMigrate).toHaveBeenCalledTimes(1);
    expect(deps.cloneDataFromPublic).not.toHaveBeenCalled();
    expect(deps.runPreviewSeed).toHaveBeenCalledTimes(1);
  });

  it("clones after a reset (didReset) on the gated path", async () => {
    const deps = makeDeps({
      isNew: false,
      atHead: false,
      reset: true,
      replayed: true,
    });
    await run(PREVIEW_SCHEMA, deps);

    expect(deps.runMigrate).toHaveBeenCalledTimes(2);
    expect(deps.cloneDataFromPublic).toHaveBeenCalledTimes(1);
  });

  it("plain-builds preview indexes AFTER migrate and AFTER the clone (ISS-4437)", async () => {
    const deps = makeDeps({
      isNew: false,
      atHead: false,
      reset: true,
      replayed: true,
    });
    await run(PREVIEW_SCHEMA, deps);

    expect(deps.plainBuildPreviewConcurrentIndexes).toHaveBeenCalledTimes(1);
    const migrateOrder = deps.runMigrate.mock.invocationCallOrder[0];
    const cloneOrder = deps.cloneDataFromPublic.mock.invocationCallOrder[0];
    const plainBuildOrder =
      deps.plainBuildPreviewConcurrentIndexes.mock.invocationCallOrder[0];
    expect(migrateOrder).toBeLessThan(cloneOrder);
    expect(cloneOrder).toBeLessThan(plainBuildOrder);
  });

  it("persists the clone BEFORE the plain-build so a fail-then-retry keeps data (ISS-4437)", async () => {
    const first = makeDeps({ isNew: true, atHead: true, replayed: true });
    first.plainBuildPreviewConcurrentIndexes.mockRejectedValueOnce(
      new Error("transient build failure")
    );
    await expect(run(PREVIEW_SCHEMA, first)).rejects.toThrow(
      TRANSIENT_BUILD_RE
    );
    expect(first.cloneDataFromPublic).toHaveBeenCalledTimes(1);
    expect(first.cloneDataFromPublic.mock.invocationCallOrder[0]).toBeLessThan(
      first.plainBuildPreviewConcurrentIndexes.mock.invocationCallOrder[0]
    );

    const retry = makeDeps({ isNew: false, atHead: true });
    await run(PREVIEW_SCHEMA, retry);
    expect(retry.runMigrate).not.toHaveBeenCalled();
    expect(retry.cloneDataFromPublic).not.toHaveBeenCalled();
    expect(retry.plainBuildPreviewConcurrentIndexes).toHaveBeenCalledTimes(1);
  });

  it("never probes a brand-new schema; migrates and clones it", async () => {
    const deps = makeDeps({ isNew: true, atHead: true });
    await run(EXPLICIT_SCHEMA, deps);

    expect(deps.probePreviewSchemaAtHead).not.toHaveBeenCalled();
    expect(deps.withMigrationSerializeLock).toHaveBeenCalledTimes(1);
    expect(deps.runMigrate).toHaveBeenCalledTimes(1);
    expect(deps.cloneDataFromPublic).toHaveBeenCalledTimes(1);
  });

  it("takes the normal gated path for the public schema (probe returns false)", async () => {
    const deps = makeDeps({ isNew: false, atHead: false });
    await run("public", deps);

    expect(deps.withMigrationSerializeLock).toHaveBeenCalledTimes(1);
    expect(deps.runMigrate).toHaveBeenCalledTimes(1);
  });

  it("always ensures the schema, upserts the registry, and seeds (parity guard)", async () => {
    const deps = makeDeps({ isNew: false, atHead: false });
    await run(PREVIEW_SCHEMA, deps);

    expect(deps.ensureSchemaExists).toHaveBeenCalledTimes(1);
    expect(deps.upsertSchemaRegistry).toHaveBeenCalledTimes(1);
    expect(deps.runPreviewSeed).toHaveBeenCalledTimes(1);
  });
});

describe("runMigrationPipeline threads prismaCli.migrationsDir into every migration-file reader (ISS-6810)", () => {
  it("hands every reader-consuming step readers bound to the run's directory", async () => {
    const { mkdtempSync, mkdirSync, writeFileSync, rmSync } = await import(
      "node:fs"
    );
    const { tmpdir } = await import("node:os");
    const path = await import("node:path");
    const migrationsDir = mkdtempSync(
      path.join(tmpdir(), "iss6810-migrations-")
    );
    const migration = "20990101000000_iss6810_probe";
    mkdirSync(path.join(migrationsDir, migration));
    writeFileSync(
      path.join(migrationsDir, migration, "migration.sql"),
      "SELECT 1;"
    );

    try {
      const deps = makeDeps({ isNew: false, atHead: false, reset: false });
      await runMigrationPipeline("postgres://x", PREVIEW_SCHEMA, "b", {
        ...deps,
        prismaCli: { migrationsDir },
      });

      const readersHandedTo = (mock: { mock: { calls: unknown[][] } }) =>
        mock.mock.calls[0]?.at(-1) as
          | {
              readMigrationSql?: (name: string) => string;
              listMigrationDirs?: () => string[];
            }
          | undefined;
      const consumers = {
        probe: readersHandedTo(deps.probePreviewSchemaAtHead),
        preflight: readersHandedTo(deps.assertMigrateRoleOwnsSchema),
        prestamp: readersHandedTo(deps.prestampSkippableMigrationsViaSql),
        plainIndex: readersHandedTo(deps.plainBuildPreviewConcurrentIndexes),
      };

      for (const [name, readers] of Object.entries(consumers)) {
        expect(readers?.readMigrationSql, name).toBeTypeOf("function");
        expect(readers?.listMigrationDirs, name).toBeTypeOf("function");
        expect(readers?.readMigrationSql?.(migration), name).toBe("SELECT 1;");
        expect(readers?.listMigrationDirs?.(), name).toEqual([migration]);
      }
    } finally {
      rmSync(migrationsDir, { force: true, recursive: true });
    }
  });

  it("hands them nothing when no directory is named, so each keeps its cwd default", async () => {
    const deps = makeDeps({ isNew: false, atHead: false, reset: false });
    await run(PREVIEW_SCHEMA, deps);

    expect(deps.probePreviewSchemaAtHead.mock.calls[0]?.at(2)).toEqual({});
    expect(deps.assertMigrateRoleOwnsSchema.mock.calls[0]?.at(2)).toEqual({});
    expect(deps.prestampSkippableMigrationsViaSql.mock.calls[0]?.at(2)).toEqual(
      { freshSchema: false }
    );
    expect(
      deps.plainBuildPreviewConcurrentIndexes.mock.calls[0]?.at(2)
    ).toEqual({
      budgetMs: undefined,
    });
  });
});

describe("runMigrationPipeline tells the pre-stamp whether the schema is fresh (ISS-6814)", () => {
  it("a brand-new schema pre-stamps as fresh", async () => {
    const deps = makeDeps({
      isNew: true,
      atHead: true,
      reset: false,
      replayed: true,
    });
    await run(PREVIEW_SCHEMA, deps);

    expect(deps.prestampSkippableMigrationsViaSql).toHaveBeenCalledTimes(1);
    expect(
      deps.prestampSkippableMigrationsViaSql.mock.calls[0]?.at(2)
    ).toMatchObject({ freshSchema: true });
  });

  it("an existing schema pre-stamps as not fresh", async () => {
    const deps = makeDeps({ isNew: false, atHead: false, reset: false });
    await run(PREVIEW_SCHEMA, deps);

    expect(
      deps.prestampSkippableMigrationsViaSql.mock.calls[0]?.at(2)
    ).toMatchObject({ freshSchema: false });
  });

  it("recovery's re-stamp (after a reset) is fresh by construction, over the run's readers", async () => {
    vi.mocked(recoverMigrateDeployFailure).mockClear();
    vi.mocked(prestampSkippableMigrationsViaSql).mockClear();
    const migrationsDir = "/tmp/iss6814-not-cwd/migrations";

    await runMigrateWithRetry(
      "postgres://x",
      PREVIEW_SCHEMA,
      "branch",
      undefined,
      {},
      { migrationsDir }
    );
    const recoveryDeps = vi.mocked(recoverMigrateDeployFailure).mock
      .calls[0][1];
    expect(recoveryDeps.prestampSkippableMigrations).toBeTypeOf("function");

    await expect(
      recoveryDeps.prestampSkippableMigrations?.("postgres://x", PREVIEW_SCHEMA)
    ).resolves.toBeUndefined();

    const passed = vi
      .mocked(prestampSkippableMigrationsViaSql)
      .mock.calls.at(-1)?.[2];
    expect(passed).toMatchObject({ freshSchema: true });
    expect(passed?.readMigrationSql).toBeTypeOf("function");
  });
});

describe("applyMigrationsToSchema (FEA-3071 Slice 2 shared core)", () => {
  it("at head → 0 gate, 0 clone, didReset:false, and NEVER ensures/upserts/seeds", async () => {
    const deps = makeDeps({ isNew: false, atHead: true });
    const result = await applyMigrationsToSchema(
      "postgres://x",
      PREVIEW_SCHEMA,
      "branch",
      { isNew: false },
      deps
    );

    expect(result).toEqual({
      didReset: false,
      invalidIndexes: [],
    });
    expect(deps.probePreviewSchemaAtHead).toHaveBeenCalledTimes(1);
    expect(deps.withMigrationSerializeLock).not.toHaveBeenCalled();
    expect(deps.cloneDataFromPublic).not.toHaveBeenCalled();
    expect(deps.ensureSchemaExists).not.toHaveBeenCalled();
    expect(deps.upsertSchemaRegistry).not.toHaveBeenCalled();
    expect(deps.runPreviewSeed).not.toHaveBeenCalled();
  });

  it("behind → gate + migrate, returns didReset from runMigrate", async () => {
    const deps = makeDeps({ isNew: false, atHead: false, reset: false });
    const result = await applyMigrationsToSchema(
      "postgres://x",
      PREVIEW_SCHEMA,
      "branch",
      { isNew: false },
      deps
    );
    expect(result).toEqual({
      didReset: false,
      invalidIndexes: [],
    });
    expect(deps.withMigrationSerializeLock).toHaveBeenCalledTimes(1);
    expect(deps.runMigrate).toHaveBeenCalledTimes(1);
  });

  it("reset → clones and returns didReset:true", async () => {
    const deps = makeDeps({
      isNew: false,
      atHead: false,
      reset: true,
      replayed: true,
    });
    const result = await applyMigrationsToSchema(
      "postgres://x",
      PREVIEW_SCHEMA,
      "branch",
      { isNew: false },
      deps
    );
    expect(result).toEqual({
      didReset: true,
      invalidIndexes: [],
    });
    expect(deps.cloneDataFromPublic).toHaveBeenCalledTimes(1);
  });

  it("fails the run when a post-reset clone fails (ISS-11785)", async () => {
    const deps = makeDeps({
      isNew: false,
      atHead: false,
      reset: true,
      cloneOk: false,
      replayed: true,
    });
    await expect(
      applyMigrationsToSchema(
        "postgres://x",
        PREVIEW_SCHEMA,
        "branch",
        { isNew: false },
        deps
      )
    ).rejects.toThrow(CLONE_FAILED_RE);
    expect(deps.dropSchema).toHaveBeenCalledWith(
      "postgres://x",
      PREVIEW_SCHEMA
    );
  });

  it("threads serializeMode and serializeBudgetMs into the gate opts", async () => {
    const deps = makeDeps({ isNew: false, atHead: false });
    await applyMigrationsToSchema(
      "postgres://x",
      PREVIEW_SCHEMA,
      "branch",
      { isNew: false, serializeMode: "skip", serializeBudgetMs: 4242 },
      deps
    );
    expect(deps.withMigrationSerializeLock).toHaveBeenCalledWith(
      expect.objectContaining({ onContended: "skip", budgetMs: 4242 }),
      expect.any(Function)
    );
  });

  it("isNew skips the probe and clones", async () => {
    const deps = makeDeps({ isNew: true, atHead: true });
    const result = await applyMigrationsToSchema(
      "postgres://x",
      EXPLICIT_SCHEMA,
      "branch",
      { isNew: true },
      deps
    );
    expect(deps.probePreviewSchemaAtHead).not.toHaveBeenCalled();
    expect(result).toEqual({
      didReset: false,
      invalidIndexes: [],
    });
    expect(deps.cloneDataFromPublic).toHaveBeenCalledTimes(1);
  });
});

describe("merge-queue ref clone skip (ISS-5285)", () => {
  it("skips the data clone for a new schema on a gh-readonly-queue ref, still migrating; skipped ≠ failed", async () => {
    const deps = makeDeps({ isNew: true });
    const result = await applyMigrationsToSchema(
      "postgres://x",
      PREVIEW_SCHEMA,
      MERGE_QUEUE_REF,
      { isNew: true },
      deps
    );

    expect(deps.runMigrate).toHaveBeenCalledTimes(1);
    expect(deps.cloneDataFromPublic).not.toHaveBeenCalled();
    expect(result).toEqual({
      didReset: false,
      invalidIndexes: [],
    });
  });

  it("skips the post-reset clone on a gh-readonly-queue ref", async () => {
    const deps = makeDeps({ isNew: false, atHead: false, reset: true });
    const result = await applyMigrationsToSchema(
      "postgres://x",
      PREVIEW_SCHEMA,
      MERGE_QUEUE_REF,
      { isNew: false },
      deps
    );

    expect(deps.cloneDataFromPublic).not.toHaveBeenCalled();
    expect(result).toEqual({
      didReset: true,
      invalidIndexes: [],
    });
  });

  it("still clones a new schema on a non-queue ref", async () => {
    const deps = makeDeps({ isNew: true, replayed: true });
    const result = await applyMigrationsToSchema(
      "postgres://x",
      PREVIEW_SCHEMA,
      "feat/my-branch",
      { isNew: true },
      deps
    );

    expect(deps.cloneDataFromPublic).toHaveBeenCalledTimes(1);
    expect(result).toEqual({
      didReset: false,
      invalidIndexes: [],
    });
  });

  it("threads the queue ref through runMigrationPipeline: migrate + seed run, clone does not", async () => {
    const deps = makeDeps({ isNew: true });
    await runMigrationPipeline(
      "postgres://x",
      PREVIEW_SCHEMA,
      MERGE_QUEUE_REF,
      deps
    );

    expect(deps.ensureSchemaExists).toHaveBeenCalledTimes(1);
    expect(deps.upsertSchemaRegistry).toHaveBeenCalledTimes(1);
    expect(deps.runMigrate).toHaveBeenCalledTimes(1);
    expect(deps.cloneDataFromPublic).not.toHaveBeenCalled();
    expect(deps.plainBuildPreviewConcurrentIndexes).toHaveBeenCalledTimes(1);
    expect(deps.runPreviewSeed).toHaveBeenCalledTimes(1);
  });
});

describe("runMigrateWithRetry recovery-upsert injection (FEA-3071 Slice 2)", () => {
  it("forwards the injected recovery upsert to recovery — the walk's TTL-safe no-op path", async () => {
    vi.mocked(recoverMigrateDeployFailure).mockClear();
    const injectedUpsert = vi.fn(() => Promise.resolve());

    await runMigrateWithRetry(
      "postgres://x",
      PREVIEW_SCHEMA,
      "branch",
      injectedUpsert
    );

    expect(recoverMigrateDeployFailure).toHaveBeenCalledTimes(1);
    const recoveryDeps = vi.mocked(recoverMigrateDeployFailure).mock
      .calls[0][1];
    expect(recoveryDeps.upsertSchemaRegistry).toBe(injectedUpsert);
    expect(recoveryDeps.upsertSchemaRegistry).not.toBe(upsertSchemaRegistry);
  });

  it("defaults to the real registry upsert when none is injected (pipeline path)", async () => {
    vi.mocked(recoverMigrateDeployFailure).mockClear();

    await runMigrateWithRetry("postgres://x", PREVIEW_SCHEMA, "branch");

    const recoveryDeps = vi.mocked(recoverMigrateDeployFailure).mock
      .calls[0][1];
    expect(recoveryDeps.upsertSchemaRegistry).toBe(upsertSchemaRegistry);
  });
});

describe("ownership preflight wiring (ISS-5952)", () => {
  it("runs the preflight BEFORE the gate and migrate on the public-schema path", async () => {
    const deps = makeDeps({ isNew: false, atHead: false });
    await run("public", deps);

    expect(deps.assertMigrateRoleOwnsSchema).toHaveBeenCalledTimes(1);
    expect(deps.assertMigrateRoleOwnsSchema).toHaveBeenCalledWith(
      "postgres://x",
      "public",
      {}
    );
    const preflightOrder =
      deps.assertMigrateRoleOwnsSchema.mock.invocationCallOrder[0];
    const gateOrder =
      deps.withMigrationSerializeLock.mock.invocationCallOrder[0];
    const migrateOrder = deps.runMigrate.mock.invocationCallOrder[0];
    expect(preflightOrder).toBeLessThan(gateOrder);
    expect(preflightOrder).toBeLessThan(migrateOrder);
  });

  it("a preflight rejection fails the run before migrate deploy is ever invoked", async () => {
    const deps = makeDeps({ isNew: false, atHead: false });
    deps.assertMigrateRoleOwnsSchema.mockRejectedValueOnce(
      new Error("schema_ownership_drift")
    );

    await expect(run("public", deps)).rejects.toThrow(OWNERSHIP_DRIFT_RE);
    expect(deps.withMigrationSerializeLock).not.toHaveBeenCalled();
    expect(deps.prestampSkippableMigrationsViaSql).not.toHaveBeenCalled();
    expect(deps.runMigrate).not.toHaveBeenCalled();
  });

  it("does not run when the preview at-head probe already skipped migrate", async () => {
    const deps = makeDeps({ isNew: false, atHead: true });
    await run(PREVIEW_SCHEMA, deps);

    expect(deps.assertMigrateRoleOwnsSchema).not.toHaveBeenCalled();
  });
});

describe("direct SQL replay on a fresh preview schema (ISS-8039)", () => {
  it("replaces the migrate-deploy spawn when the replay claims a new schema", async () => {
    const deps = makeDeps({ isNew: true, replayed: true, atHead: true });
    await run(PREVIEW_SCHEMA, deps);

    expect(deps.replayPendingMigrationsViaSql).toHaveBeenCalledTimes(1);
    expect(deps.runMigrate).not.toHaveBeenCalled();
    expect(serializeGateCalls(deps)).toHaveLength(1);
    expect(deps.cloneDataFromPublic).toHaveBeenCalledTimes(1);
  });

  it("falls back to migrate deploy when the replay declines", async () => {
    const deps = makeDeps({ isNew: true, replayed: false });
    await run(EXPLICIT_SCHEMA, deps);

    expect(deps.replayPendingMigrationsViaSql).toHaveBeenCalledTimes(1);
    expect(deps.runMigrate).toHaveBeenCalledTimes(1);
    expect(deps.cloneDataFromPublic).toHaveBeenCalledTimes(1);
  });

  it("never offers an EXISTING schema to the replay", async () => {
    const deps = makeDeps({ isNew: false, atHead: false, replayed: true });
    await run(PREVIEW_SCHEMA, deps);

    expect(deps.replayPendingMigrationsViaSql).not.toHaveBeenCalled();
    expect(deps.runMigrate).toHaveBeenCalledTimes(1);
  });

  it("runs AFTER the pre-stamp, whose rows it treats as already applied", async () => {
    const deps = makeDeps({ isNew: true, replayed: true });
    await run(PREVIEW_SCHEMA, deps);

    const prestampOrder =
      deps.prestampSkippableMigrationsViaSql.mock.invocationCallOrder[0];
    const replayOrder =
      deps.replayPendingMigrationsViaSql.mock.invocationCallOrder[0];
    expect(prestampOrder).toBeDefined();
    expect(replayOrder).toBeGreaterThan(prestampOrder as number);
  });
});

describe("ISS-8039 replay: the serialize gate is a precondition, not decoration", () => {
  it("declines the replay when the gate FAILED OPEN, leaving the CLI to run", async () => {
    const deps = makeDeps({
      isNew: true,
      replayed: true,
      gateOutcome: MigrateGateOutcome.FailOpen,
    });
    await run(EXPLICIT_SCHEMA, deps);

    expect(deps.replayPendingMigrationsViaSql).not.toHaveBeenCalled();
    expect(deps.runMigrate).toHaveBeenCalledTimes(1);
  });

  it("takes the replay when the gate was ACQUIRED", async () => {
    const deps = makeDeps({
      isNew: true,
      replayed: true,
      atHead: true,
      gateOutcome: MigrateGateOutcome.Acquired,
    });
    await run(PREVIEW_SCHEMA, deps);

    expect(deps.replayPendingMigrationsViaSql).toHaveBeenCalledTimes(1);
    expect(deps.runMigrate).not.toHaveBeenCalled();
  });

  it("hands the replay the run's migration-file readers (ISS-6810)", async () => {
    const { mkdtempSync, mkdirSync, writeFileSync, rmSync } = await import(
      "node:fs"
    );
    const { tmpdir } = await import("node:os");
    const path = await import("node:path");
    const migrationsDir = mkdtempSync(
      path.join(tmpdir(), "iss8039-migrations-")
    );
    const migration = "20990101000000_iss8039_probe";
    mkdirSync(path.join(migrationsDir, migration));
    writeFileSync(
      path.join(migrationsDir, migration, "migration.sql"),
      "SELECT 1;"
    );

    try {
      const deps = makeDeps({ isNew: true, replayed: true });
      await runMigrationPipeline("postgres://x", PREVIEW_SCHEMA, "b", {
        ...deps,
        prismaCli: { migrationsDir },
      });

      const readers = deps.replayPendingMigrationsViaSql.mock.calls[0]?.at(
        -1
      ) as
        | {
            readMigrationSql?: (name: string) => string;
            listMigrationDirs?: () => string[];
          }
        | undefined;
      expect(readers?.readMigrationSql?.(migration)).toBe("SELECT 1;");
      expect(readers?.listMigrationDirs?.()).toEqual([migration]);
    } finally {
      rmSync(migrationsDir, { force: true, recursive: true });
    }
  });
});

describe("ISS-8039 telemetry: migrate_ms stays interpretable", () => {
  async function emittedExecutor(opts: {
    isNew: boolean;
    replayed: boolean;
    schema?: string;
  }): Promise<string | null | undefined> {
    const events: { migrate_executor?: string | null }[] = [];
    await applyMigrationsToSchema(
      "postgres://x",
      opts.schema ?? PREVIEW_SCHEMA,
      "b",
      {
        isNew: opts.isNew,
        telemetry: {
          emit: (event: { migrate_executor?: string | null }) => {
            events.push(event);
          },
        },
      },
      makeDeps({
        isNew: opts.isNew,
        replayed: opts.replayed,
        atHead: opts.isNew,
      })
    );
    return events[0]?.migrate_executor;
  }

  it("tells the SQL replay apart from a Prisma deploy", async () => {
    expect(await emittedExecutor({ isNew: true, replayed: true })).toBe(
      "sql_replay"
    );
    expect(
      await emittedExecutor({
        isNew: true,
        replayed: false,
        schema: EXPLICIT_SCHEMA,
      })
    ).toBe("prisma_cli");
    expect(await emittedExecutor({ isNew: false, replayed: false })).toBe(
      "prisma_cli"
    );
  });
});

describe("the preview reset mode reaches recovery through both adapters (ISS-11785)", () => {
  function depsWithoutRunMigrate() {
    const { runMigrate: _runMigrate, ...deps } = makeDeps({
      isNew: false,
      atHead: false,
    });
    return deps;
  }

  function recoveryResetMode(): PreviewResetMode | undefined {
    return vi.mocked(recoverMigrateDeployFailure).mock.calls[0]?.[1]
      .previewReset;
  }

  it("the pipeline's default adapter: ResetOnly for a branch preview", async () => {
    vi.mocked(recoverMigrateDeployFailure).mockClear();
    await applyMigrationsToSchema(
      "postgres://x",
      PREVIEW_SCHEMA,
      "feat/my-branch",
      { isNew: false },
      depsWithoutRunMigrate()
    );
    expect(recoveryResetMode()).toBe(PreviewResetMode.ResetOnly);
  });

  it("the pipeline's default adapter: Remigrate for a merge-queue preview", async () => {
    vi.mocked(recoverMigrateDeployFailure).mockClear();
    await applyMigrationsToSchema(
      "postgres://x",
      PREVIEW_SCHEMA,
      MERGE_QUEUE_REF,
      { isNew: false },
      depsWithoutRunMigrate()
    );
    expect(recoveryResetMode()).toBe(PreviewResetMode.Remigrate);
  });

  it("the migrator walk's adapter: ResetOnly for a branch preview", async () => {
    vi.mocked(recoverMigrateDeployFailure).mockClear();
    await defaultApplyToSchema(
      "postgres://x",
      PREVIEW_SCHEMA,
      60_000,
      () => Promise.resolve("postgres://x"),
      "feat/my-branch",
      depsWithoutRunMigrate()
    );
    expect(recoveryResetMode()).toBe(PreviewResetMode.ResetOnly);
  });

  it("the direct retry adapter defaults to Never for a retained branch", async () => {
    vi.mocked(recoverMigrateDeployFailure).mockClear();
    await runMigrateWithRetry(
      "postgres://x",
      normalizePreviewSchemaName("vibe/direct"),
      "vibe/direct"
    );
    expect(recoveryResetMode()).toBe(PreviewResetMode.Never);
  });

  it("the walk's real retry adapter preserves Never without branch provenance", async () => {
    vi.mocked(recoverMigrateDeployFailure).mockClear();
    await defaultApplyToSchema(
      "postgres://x",
      normalizePreviewSchemaName("vibe/missing"),
      60_000,
      () => Promise.resolve("postgres://x"),
      undefined,
      depsWithoutRunMigrate()
    );
    expect(recoveryResetMode()).toBe(PreviewResetMode.Never);
  });
});
