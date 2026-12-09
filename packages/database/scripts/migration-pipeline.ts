import { CloneFailedError, cloneDataFromPublic } from "./clone-schema";
import { type InvalidIndex, sweepInvalidIndexes } from "./invalid-index-sweep";
import {
  type PreviewResetMode,
  recoverMigrateDeployFailure,
} from "./migrate-deploy-recovery";
import {
  isPrismaAdvisoryLockError,
  isTransientConnectionError,
  isTransientMigrateDeployError,
  MIGRATE_DEPLOY_RETRY,
  withRetry,
} from "./migrate-retry";
import {
  createMigrateRunRecorder,
  type MigrateDeployEvent,
  MigrateExecutor,
  MigrateGateOutcome,
  MigrateOutcome,
  type MigrateResetKind,
  readMigrateTelemetryEnv,
  type TerminalMigrateOutcome,
} from "./migrate-telemetry";
import {
  type SerializeLockContendedMode,
  type SerializeLockOutcome,
  withMigrationSerializeLock,
} from "./migration-lock";
import { assertMigrateRoleOwnsSchema } from "./ownership-preflight";
import { probePreviewSchemaAtHead } from "./preview-at-head";
import {
  clearIncompletePreviewBuild,
  PreviewBuildState,
  readIncompletePreviewBuild,
} from "./preview-build-state";
import {
  isCloneFirstSchema,
  populateEmptySchema,
  replayResetSchema,
  withPreviewBuildLock,
} from "./preview-clone-first";
import { plainBuildPreviewConcurrentIndexes } from "./preview-plain-index";
import {
  type PrestampDeps,
  prestampSkippableMigrationsViaSql,
} from "./preview-prestamp";
import { selectPreviewResetMode } from "./preview-reset-policy";
import {
  dropSchema,
  ensureSchemaExists,
  isPreviewSchema,
  resetSchema,
  upsertSchemaRegistry,
} from "./preview-schema";
import { runPreviewSeed } from "./preview-seed";
import { replayPendingMigrationsViaSql } from "./preview-sql-replay";
import {
  type MigrationFileReaders,
  migrationFileReaders,
  type PrismaCliOptions,
  runPrismaCli,
  writeCliOutput,
} from "./prisma-cli";
import {
  readVibeEnvironmentMarker,
  type VibeEnvironmentMarker,
  type VibeEnvironmentMode,
  writeVibeEnvironmentMarker,
} from "./vibe-environment";
import { ensureSchemaForBuild } from "./vibe-environment-build";
import { isVibeEnvironmentSchema } from "./vibe-environment-retention";

export type RunMigrateHooks = {
  onAttempts?: (attempt: number) => void;
  onResetKind?: (kind: MigrateResetKind) => void;
};

export type MigrateTelemetryHooks = {
  env?: NodeJS.ProcessEnv;
  now?: () => number;
  emit?: (event: MigrateDeployEvent) => void;
};

function classifyMigrateOutcome(caught: unknown): TerminalMigrateOutcome {
  if (caught === undefined) {
    return MigrateOutcome.Ok;
  }
  return isPrismaAdvisoryLockError(caught)
    ? MigrateOutcome.P1002
    : MigrateOutcome.OtherError;
}

async function runMigrateDeploy(
  databaseUrl: string,
  cli: PrismaCliOptions
): Promise<void> {
  const result = await runPrismaCli(["migrate", "deploy"], databaseUrl, cli);
  writeCliOutput(result);

  if (result.error || result.status !== 0) {
    const error =
      result.error ??
      new Error(
        `prisma migrate deploy failed with exit code ${result.status ?? "unknown"}`
      );
    (error as Error & { stdout?: string; stderr?: string }).stdout =
      result.stdout;
    (error as Error & { stdout?: string; stderr?: string }).stderr =
      result.stderr;
    throw error;
  }
}

async function resolveFailedMigration(
  databaseUrl: string,
  migrationName: string,
  cli: PrismaCliOptions
): Promise<void> {
  console.log(`↪ Marking migration ${migrationName} as rolled-back...`);
  const result = await runPrismaCli(
    ["migrate", "resolve", "--rolled-back", migrationName],
    databaseUrl,
    cli
  );
  writeCliOutput(result);

  if (result.error || result.status !== 0) {
    throw new Error(
      `prisma migrate resolve --rolled-back ${migrationName} failed: ${result.stderr || result.error?.message}`
    );
  }
}

export function runMigrateWithRetry(
  databaseUrl: string,
  schema: string | null,
  branch: string | undefined,
  recoveryUpsert: (
    databaseUrl: string,
    schema: string | null,
    branch: string | undefined
  ) => Promise<void> = upsertSchemaRegistry,
  hooks: RunMigrateHooks = {},
  cli: PrismaCliOptions = {},
  previewReset?: PreviewResetMode
): Promise<boolean> {
  const deploy = (url: string) => runMigrateDeploy(url, cli);
  const resetMode = previewReset ?? selectPreviewResetMode({ schema, branch });
  return withRetry(() => deploy(databaseUrl), isTransientMigrateDeployError, {
    ...MIGRATE_DEPLOY_RETRY,
    onAttempts: hooks.onAttempts,
  })
    .then(() => false)
    .catch((error) =>
      recoverMigrateDeployFailure(
        {
          databaseUrl,
          schema,
          branch,
          error,
        },
        {
          runMigrateDeploy: deploy,
          resolveFailedMigration: (url, migrationName) =>
            resolveFailedMigration(url, migrationName, cli),
          resetSchema,
          upsertSchemaRegistry: recoveryUpsert,
          prestampSkippableMigrations: (url, recoverySchema) =>
            prestampSkippableMigrationsViaSql(url, recoverySchema, {
              ...migrationFileReaders(cli),
              freshSchema: true,
            }),
          onResetKind: hooks.onResetKind,
          previewReset: resetMode,
        }
      )
    );
}

export type MigrationPipelineDeps = {
  ensureSchemaExists: (
    databaseUrl: string,
    schema: string | null
  ) => Promise<boolean>;
  upsertSchemaRegistry: (
    databaseUrl: string,
    schema: string | null,
    branch: string | undefined
  ) => Promise<void>;
  probePreviewSchemaAtHead: (
    databaseUrl: string,
    schema: string | null,
    readers?: MigrationFileReaders
  ) => Promise<boolean>;
  withMigrationSerializeLock: (
    opts: {
      databaseUrl: string;
      onContended?: SerializeLockContendedMode;
      budgetMs?: number;
      lockKey?: number;
      onOutcome?: (outcome: SerializeLockOutcome, waitMs: number) => void;
    },
    fn: () => Promise<boolean>
  ) => Promise<boolean>;
  prestampSkippableMigrationsViaSql: (
    databaseUrl: string,
    schema: string | null,
    opts?: MigrationFileReaders & Pick<PrestampDeps, "freshSchema">
  ) => Promise<void>;
  plainBuildPreviewConcurrentIndexes: (
    databaseUrl: string,
    schema: string | null,
    opts?: { budgetMs?: number } & MigrationFileReaders
  ) => Promise<void>;
  sweepInvalidIndexes: (
    databaseUrl: string,
    schema: string | null,
    opts?: { budgetMs?: number }
  ) => Promise<InvalidIndex[] | null>;
  replayPendingMigrationsViaSql: (
    databaseUrl: string,
    schema: string | null,
    readers?: MigrationFileReaders & { appliedInSchema?: string }
  ) => Promise<boolean>;
  runMigrate: (
    databaseUrl: string,
    schema: string | null,
    branch: string | undefined,
    hooks?: RunMigrateHooks,
    cli?: PrismaCliOptions,
    previewReset?: PreviewResetMode
  ) => Promise<boolean>;
  cloneDataFromPublic: (databaseUrl: string, schema: string) => Promise<void>;
  dropSchema: (databaseUrl: string, schema: string | null) => Promise<void>;
  runPreviewSeed: (databaseUrl: string, schema: string | null) => void;
  readVibeEnvironmentMarker: (
    databaseUrl: string,
    schema: string | null
  ) => Promise<VibeEnvironmentMarker | null>;
  writeVibeEnvironmentMarker: (
    databaseUrl: string,
    schema: string,
    marker: VibeEnvironmentMarker
  ) => Promise<void>;
  readIncompletePreviewBuild: typeof readIncompletePreviewBuild;
  clearIncompletePreviewBuild: typeof clearIncompletePreviewBuild;
  withRetry: (
    fn: () => Promise<void>,
    isTransient: (error: unknown) => boolean,
    opts: { attempts: number }
  ) => Promise<void>;
  assertMigrateRoleOwnsSchema: (
    databaseUrl: string,
    schema: string | null,
    readers?: MigrationFileReaders
  ) => Promise<void>;
  refreshDatabaseUrl?: () => Promise<string>;
  prismaCli?: PrismaCliOptions;
};

const DEFAULT_PIPELINE_DEPS: MigrationPipelineDeps = {
  ensureSchemaExists,
  upsertSchemaRegistry,
  probePreviewSchemaAtHead: (databaseUrl, schema, readers) =>
    probePreviewSchemaAtHead(databaseUrl, schema, readers),
  withMigrationSerializeLock,
  prestampSkippableMigrationsViaSql: (databaseUrl, schema, readers) =>
    prestampSkippableMigrationsViaSql(databaseUrl, schema, readers),
  replayPendingMigrationsViaSql: (databaseUrl, schema, readers) =>
    replayPendingMigrationsViaSql(databaseUrl, schema, readers),
  plainBuildPreviewConcurrentIndexes,
  sweepInvalidIndexes,
  runMigrate: (databaseUrl, schema, branch, hooks, cli, previewReset) =>
    runMigrateWithRetry(
      databaseUrl,
      schema,
      branch,
      undefined,
      hooks,
      cli,
      previewReset
    ),
  cloneDataFromPublic,
  dropSchema,
  runPreviewSeed,
  readVibeEnvironmentMarker: (databaseUrl, schema) =>
    readVibeEnvironmentMarker(databaseUrl, schema),
  writeVibeEnvironmentMarker: (databaseUrl, schema, marker) =>
    writeVibeEnvironmentMarker(databaseUrl, schema, marker),
  readIncompletePreviewBuild,
  clearIncompletePreviewBuild,
  withRetry,
  assertMigrateRoleOwnsSchema: (databaseUrl, schema, readers) =>
    assertMigrateRoleOwnsSchema(databaseUrl, schema, readers),
};

export async function applyMigrationsToSchema(
  databaseUrl: string,
  schema: string | null,
  branch: string | undefined,
  opts: {
    isNew: boolean;
    serializeMode?: SerializeLockContendedMode;
    serializeBudgetMs?: number;
    telemetry?: MigrateTelemetryHooks;
    vibeEnvironment?: boolean;
    vibeEnvironmentRebuilt?: boolean;
  },
  overrides: Partial<MigrationPipelineDeps> = {}
): Promise<{
  didReset: boolean;
  invalidIndexes: InvalidIndex[] | null;
}> {
  const deps = { ...DEFAULT_PIPELINE_DEPS, ...overrides };
  const { isNew } = opts;
  const vibeEnvironment = opts.vibeEnvironment ?? false;
  const serializeMode = opts.serializeMode ?? "run";
  const cloneFirst = isCloneFirstSchema(schema, branch) && !vibeEnvironment;

  const recorder = createMigrateRunRecorder({
    schema,
    isPreview: isPreviewSchema(schema),
    env: readMigrateTelemetryEnv(opts.telemetry?.env ?? process.env),
    now: opts.telemetry?.now,
    emit: opts.telemetry?.emit,
  });
  recorder.start();
  let caught: unknown;
  const readers = migrationFileReaders(deps.prismaCli ?? {});
  const emptySchemaContext = schema && {
    databaseUrl,
    schema,
    branch,
    deps,
    readers,
    recorder,
    serializeMode,
    serializeBudgetMs: opts.serializeBudgetMs,
    postCloneUrl: () =>
      refreshedOrOriginalUrl(databaseUrl, deps.refreshDatabaseUrl),
    vibeEnvironment,
  };

  try {
    await assertExistingPreviewBuildComplete(
      databaseUrl,
      schema,
      branch,
      isNew,
      deps
    );
    const previewAtHead =
      !isNew &&
      (await deps.probePreviewSchemaAtHead(databaseUrl, schema, readers));
    recorder.setAtHeadSkip(previewAtHead);

    if (previewAtHead) {
      console.log(
        `↪ ${schema} already at migration head — skipped migrate deploy (0 advisory locks, FEA-3071)`
      );
    }

    let didReset = false;
    if (!(previewAtHead || (cloneFirst && isNew))) {
      await deps.assertMigrateRoleOwnsSchema(databaseUrl, schema, readers);
      let gateOutcome: SerializeLockOutcome | null = null;
      didReset = await deps.withMigrationSerializeLock(
        {
          databaseUrl,
          onContended: serializeMode,
          budgetMs: opts.serializeBudgetMs,
          onOutcome: (outcome, waitMs) => {
            gateOutcome = outcome;
            recorder.setGate(outcome, waitMs);
          },
        },
        async () => {
          await deps.prestampSkippableMigrationsViaSql(databaseUrl, schema, {
            ...readers,
            freshSchema: isNew,
          });
          recorder.markMigrateStart();
          try {
            if (
              isNew &&
              gateOutcome === MigrateGateOutcome.Acquired &&
              (await deps.replayPendingMigrationsViaSql(
                databaseUrl,
                schema,
                readers
              ))
            ) {
              recorder.setMigrateExecutor(MigrateExecutor.SqlReplay);
              return false;
            }
            recorder.setMigrateExecutor(MigrateExecutor.PrismaCli);
            const reset = await deps.runMigrate(
              databaseUrl,
              schema,
              branch,
              {
                onAttempts: (attempt) => recorder.setAttempts(attempt),
                onResetKind: (kind) => recorder.setResetKind(kind),
              },
              deps.prismaCli,
              selectPreviewResetMode({
                schema,
                branch,
                cloneFirst,
                isNew,
                vibeEnvironmentRebuilt: opts.vibeEnvironmentRebuilt,
              })
            );
            if (reset && cloneFirst && emptySchemaContext) {
              await replayResetSchema(emptySchemaContext, gateOutcome);
            }
            return reset;
          } finally {
            recorder.markMigrateDone();
          }
        }
      );
    }

    if ((isNew || didReset) && emptySchemaContext) {
      await populateEmptySchema(emptySchemaContext, didReset);
    }

    const postCloneUrl = await refreshedOrOriginalUrl(
      databaseUrl,
      deps.refreshDatabaseUrl
    );
    await deps.plainBuildPreviewConcurrentIndexes(postCloneUrl, schema, {
      budgetMs: opts.serializeBudgetMs,
      ...readers,
    });

    let invalidIndexes: InvalidIndex[] | null = null;
    try {
      invalidIndexes = await deps.sweepInvalidIndexes(postCloneUrl, schema, {
        budgetMs: opts.serializeBudgetMs,
      });
    } catch (sweepError) {
      console.warn(
        `⚠️  INVALID-index sweep failed (non-blocking, ISS-4601); index state UNVERIFIED: ${
          sweepError instanceof Error ? sweepError.message : String(sweepError)
        }`
      );
    }
    if (invalidIndexes) {
      recorder.setInvalidIndexes(invalidIndexes.map((index) => index.name));
    }

    await completePreviewBuild(postCloneUrl, schema, branch, isNew, deps);
    return { didReset, invalidIndexes };
  } catch (error) {
    caught = error;
    throw error;
  } finally {
    recorder.finish(classifyMigrateOutcome(caught));
  }
}

export async function runMigrationPipeline(
  databaseUrl: string,
  schema: string | null,
  branch: string | undefined,
  overrides: Partial<MigrationPipelineDeps> = {},
  request: { vibeEnvironment?: VibeEnvironmentMode } = {}
): Promise<{
  invalidIndexes: InvalidIndex[] | null;
  vibeEnvironment: VibeEnvironmentMarker | null;
  rebuilt: boolean;
}> {
  const deps = { ...DEFAULT_PIPELINE_DEPS, ...overrides };

  const { invalidIndexes, vibeEnvironment, rebuilt } =
    await withPreviewBuildLock(
      deps.withMigrationSerializeLock,
      { databaseUrl, schema, branch },
      async () => {
        console.log("↪ Ensuring schema exists...");
        const built = await ensureSchemaForBuild(
          deps,
          databaseUrl,
          schema,
          request.vibeEnvironment
        );
        const { isNew } = built;
        await deps.withRetry(
          () => deps.upsertSchemaRegistry(databaseUrl, schema, branch),
          isTransientConnectionError,
          { attempts: 3 }
        );

        const applied = await applyMigrationsToSchema(
          databaseUrl,
          schema,
          branch,
          {
            isNew,
            serializeMode: "run",
            vibeEnvironment: built.vibeEnvironment !== null,
            vibeEnvironmentRebuilt:
              request.vibeEnvironment !== undefined && built.rebuilt,
          },
          overrides
        );
        return {
          invalidIndexes: applied.invalidIndexes,
          vibeEnvironment: built.vibeEnvironment,
          rebuilt: built.rebuilt,
        };
      }
    );

  if (vibeEnvironment === null) {
    const seedUrl = await refreshedOrOriginalUrl(
      databaseUrl,
      deps.refreshDatabaseUrl
    );
    deps.runPreviewSeed(seedUrl, schema);
  }

  return { invalidIndexes, vibeEnvironment, rebuilt };
}

async function refreshedOrOriginalUrl(
  databaseUrl: string,
  refreshDatabaseUrl: (() => Promise<string>) | undefined,
  logger: Pick<Console, "warn"> = console
): Promise<string> {
  if (!refreshDatabaseUrl) {
    return databaseUrl;
  }
  try {
    return await refreshDatabaseUrl();
  } catch (error) {
    logger.warn(
      `⚠️  Could not re-mint the database URL, reusing the existing one: ${
        error instanceof Error ? error.message : String(error)
      }`
    );
    return databaseUrl;
  }
}

async function assertExistingPreviewBuildComplete(
  databaseUrl: string,
  schema: string | null,
  branch: string | undefined,
  isNew: boolean,
  deps: MigrationPipelineDeps
): Promise<void> {
  if (
    isNew ||
    !schema ||
    !isPreviewSchema(schema) ||
    !isVibeEnvironmentSchema(schema, branch)
  ) {
    return;
  }
  if (await deps.readIncompletePreviewBuild(databaseUrl, schema)) {
    throw new CloneFailedError(schema, new Error(PreviewBuildState.Incomplete));
  }
}

async function completePreviewBuild(
  databaseUrl: string,
  schema: string | null,
  branch: string | undefined,
  isNew: boolean,
  deps: MigrationPipelineDeps
): Promise<void> {
  if (
    schema &&
    isPreviewSchema(schema) &&
    isVibeEnvironmentSchema(schema, undefined) &&
    (isNew || !isVibeEnvironmentSchema(schema, branch))
  ) {
    await deps.clearIncompletePreviewBuild(databaseUrl, schema);
  }
}
