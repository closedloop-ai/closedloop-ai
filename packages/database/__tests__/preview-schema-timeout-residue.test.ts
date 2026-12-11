import { describe, expect, it, vi } from "vitest";
import { categorizeSchema } from "../scripts/cleanup-preview-schemas-lib";
import { MigrateGateOutcome } from "../scripts/migrate-telemetry";
import type { MigrationPipelineDeps } from "../scripts/migration-pipeline";
import { runMigrationPipeline } from "../scripts/migration-pipeline";

const PREVIEW_SCHEMA = "preview_my_branch_abc12345";
const BRANCH = "feat/my-branch";
const DATABASE_URL = "postgres://x";
const TTL_DAYS = 7;
const NOW = new Date("2026-01-15T00:00:00.000Z");

describe("what a deadline-expired ensure leaves in the registry", () => {
  it("registers the schema before the migrate can hang", async () => {
    const { deps, isPipelinePending } = startHangingMigrate();

    await tick();

    expect(deps.upsertSchemaRegistry).toHaveBeenCalledWith(
      DATABASE_URL,
      PREVIEW_SCHEMA,
      BRANCH
    );
    expect(deps.replayPendingMigrationsViaSql).toHaveBeenCalledOnce();
    expect(deps.upsertSchemaRegistry.mock.invocationCallOrder[0]).toBeLessThan(
      deps.replayPendingMigrationsViaSql.mock.invocationCallOrder[0]
    );

    expect(await isPipelinePending()).toBe(true);
    expect(deps.cloneDataFromPublic).not.toHaveBeenCalled();
    expect(deps.runPreviewSeed).not.toHaveBeenCalled();
  });

  it("classifies the half-migrated schema as active, like any healthy preview", () => {
    const justRegistered = categorizeSchema({
      schemaName: PREVIEW_SCHEMA,
      registryRow: { lastSeenAt: NOW },
      registryTableMissing: false,
      ttlDays: TTL_DAYS,
      now: NOW,
    });

    expect(justRegistered).toBe("active");
  });

  it("decides on last-seen freshness alone, with no other input in reach", () => {
    const classify = (schemaName: string, ttlDays: number) =>
      categorizeSchema({
        schemaName,
        registryRow: { lastSeenAt: NOW },
        registryTableMissing: false,
        ttlDays,
        now: NOW,
      });

    expect(classify(PREVIEW_SCHEMA, TTL_DAYS)).toBe("active");
    expect(classify("preview_other_branch_def67890", TTL_DAYS * 10)).toBe(
      "active"
    );
  });

  it("still reaps the same schema once its TTL elapses", () => {
    const longIdle = new Date(
      NOW.getTime() - (TTL_DAYS + 1) * 24 * 3600 * 1000
    );

    expect(
      categorizeSchema({
        schemaName: PREVIEW_SCHEMA,
        registryRow: { lastSeenAt: longIdle },
        registryTableMissing: false,
        ttlDays: TTL_DAYS,
        now: NOW,
      })
    ).toBe("stale");
  });
});

function tick(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

function startHangingMigrate() {
  const deps = {
    ensureSchemaExists: vi.fn(() => Promise.resolve(true)),
    upsertSchemaRegistry: vi.fn(() => Promise.resolve()),
    probePreviewSchemaAtHead: vi.fn(() => Promise.resolve(false)),
    withMigrationSerializeLock: vi.fn(
      (
        opts: {
          onOutcome?: (outcome: MigrateGateOutcome, waitMs: number) => void;
        },
        fn: () => Promise<boolean>
      ) => {
        opts.onOutcome?.(MigrateGateOutcome.Acquired, 1);
        return fn();
      }
    ),
    prestampSkippableMigrationsViaSql: vi.fn(() => Promise.resolve()),
    replayPendingMigrationsViaSql: vi.fn(() => new Promise<boolean>(() => {})),
    plainBuildPreviewConcurrentIndexes: vi.fn(() => Promise.resolve()),
    sweepInvalidIndexes: vi.fn(() => Promise.resolve([])),
    runMigrate: vi.fn(() => Promise.resolve(false)),
    cloneDataFromPublic: vi.fn(() => Promise.resolve()),
    dropSchema: vi.fn(() => Promise.resolve()),
    runPreviewSeed: vi.fn(),
    readVibeEnvironmentMarker: vi.fn(() => Promise.resolve(null)),
    writeVibeEnvironmentMarker: vi.fn(() => Promise.resolve()),
    withRetry: vi.fn((fn: () => Promise<void>) => fn()),
    assertMigrateRoleOwnsSchema: vi.fn(() => Promise.resolve()),
    readIncompletePreviewBuild: vi.fn(() => Promise.resolve(false)),
    clearIncompletePreviewBuild: vi.fn(() => Promise.resolve()),
  } satisfies MigrationPipelineDeps;

  const outcome = runMigrationPipeline(
    DATABASE_URL,
    PREVIEW_SCHEMA,
    BRANCH,
    deps
  ).then(
    () => SETTLED,
    () => SETTLED
  );

  return { deps, isPipelinePending: () => isPending(outcome) };
}

const SETTLED = "settled" as const;
const PENDING = "pending" as const;

async function isPending(outcome: Promise<typeof SETTLED>): Promise<boolean> {
  const winner = await Promise.race([outcome, Promise.resolve(PENDING)]);
  return winner === PENDING;
}
