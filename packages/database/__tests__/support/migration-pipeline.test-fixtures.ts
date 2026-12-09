import { type Mocked, vi } from "vitest";
import { CloneFailedError } from "../../scripts/clone-schema";
import { MigrateGateOutcome } from "../../scripts/migrate-telemetry";
import type { SerializeLockContendedMode } from "../../scripts/migration-lock";
import type { MigrationPipelineDeps } from "../../scripts/migration-pipeline";

export function makePipelineDeps(opts_: {
  isNew?: boolean;
  atHead?: boolean;
  reset?: boolean;
  cloneOk?: boolean;
  replayed?: boolean;
  gateOutcome?: MigrateGateOutcome;
}): Mocked<MigrationPipelineDeps> {
  const opts = opts_;
  const gateOutcome = opts.gateOutcome ?? MigrateGateOutcome.Acquired;
  return {
    ensureSchemaExists: vi.fn<MigrationPipelineDeps["ensureSchemaExists"]>(() =>
      Promise.resolve(opts.isNew ?? false)
    ),
    upsertSchemaRegistry: vi.fn<MigrationPipelineDeps["upsertSchemaRegistry"]>(
      () => Promise.resolve()
    ),
    probePreviewSchemaAtHead: vi.fn<
      MigrationPipelineDeps["probePreviewSchemaAtHead"]
    >(() => Promise.resolve(opts.atHead ?? false)),
    withMigrationSerializeLock: vi.fn<
      MigrationPipelineDeps["withMigrationSerializeLock"]
    >(
      (
        opts: {
          databaseUrl: string;
          onContended?: SerializeLockContendedMode;
          budgetMs?: number;
          lockKey?: number;
          onOutcome?: (outcome: MigrateGateOutcome, waitMs: number) => void;
        },
        fn: () => Promise<boolean>
      ) => {
        opts.onOutcome?.(gateOutcome, 1);
        return fn();
      }
    ),
    prestampSkippableMigrationsViaSql: vi.fn<
      MigrationPipelineDeps["prestampSkippableMigrationsViaSql"]
    >(() => Promise.resolve()),
    replayPendingMigrationsViaSql: vi.fn<
      MigrationPipelineDeps["replayPendingMigrationsViaSql"]
    >(() => Promise.resolve(opts.replayed ?? false)),
    plainBuildPreviewConcurrentIndexes: vi.fn<
      MigrationPipelineDeps["plainBuildPreviewConcurrentIndexes"]
    >(() => Promise.resolve()),
    sweepInvalidIndexes: vi.fn<MigrationPipelineDeps["sweepInvalidIndexes"]>(
      () => Promise.resolve([])
    ),
    runMigrate: vi.fn<MigrationPipelineDeps["runMigrate"]>(() =>
      Promise.resolve(opts.reset ?? false)
    ),
    cloneDataFromPublic: vi.fn<MigrationPipelineDeps["cloneDataFromPublic"]>(
      (_url: string, schema: string) =>
        opts.cloneOk === false
          ? Promise.reject(
              new CloneFailedError(schema, new Error("clone failed"))
            )
          : Promise.resolve()
    ),
    dropSchema: vi.fn<MigrationPipelineDeps["dropSchema"]>(() =>
      Promise.resolve()
    ),
    runPreviewSeed: vi.fn<MigrationPipelineDeps["runPreviewSeed"]>(),
    readVibeEnvironmentMarker: vi.fn<
      MigrationPipelineDeps["readVibeEnvironmentMarker"]
    >(() => Promise.resolve(null)),
    writeVibeEnvironmentMarker: vi.fn<
      MigrationPipelineDeps["writeVibeEnvironmentMarker"]
    >(() => Promise.resolve()),
    readIncompletePreviewBuild: vi.fn<
      MigrationPipelineDeps["readIncompletePreviewBuild"]
    >(() => Promise.resolve(false)),
    clearIncompletePreviewBuild: vi.fn<
      MigrationPipelineDeps["clearIncompletePreviewBuild"]
    >(() => Promise.resolve()),
    withRetry: vi.fn<MigrationPipelineDeps["withRetry"]>(
      (fn: () => Promise<void>) => fn()
    ),
    assertMigrateRoleOwnsSchema: vi.fn<
      MigrationPipelineDeps["assertMigrateRoleOwnsSchema"]
    >(() => Promise.resolve()),
  } satisfies MigrationPipelineDeps;
}
