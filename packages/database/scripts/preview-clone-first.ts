import { createHash } from "node:crypto";
import { MERGE_QUEUE_REF_PREFIX } from "./cleanup-preview-schemas-lib";
import { PreviewResetMode } from "./migrate-deploy-recovery";
import {
  MigrateExecutor,
  MigrateGateOutcome,
  type MigrateRunRecorder,
} from "./migrate-telemetry";
import type {
  SerializeLockContendedMode,
  SerializeLockOutcome,
} from "./migration-lock";
import type { MigrationPipelineDeps } from "./migration-pipeline";
import { isPreviewSchema } from "./preview-schema";
import type { MigrationFileReaders } from "./prisma-cli";
import { isVibeEnvironmentSchema } from "./vibe-environment-retention";

export type ClonePreviewContext = {
  databaseUrl: string;
  schema: string;
  branch: string | undefined;
  deps: MigrationPipelineDeps;
  readers: MigrationFileReaders;
  recorder: MigrateRunRecorder;
  serializeMode: SerializeLockContendedMode;
  serializeBudgetMs: number | undefined;
  postCloneUrl: () => Promise<string>;
  vibeEnvironment: boolean;
};

const PUBLIC_SCHEMA = "public";

export function isCloneFirstSchema(
  schema: string | null,
  branch: string | undefined
): boolean {
  return (
    isPreviewSchema(schema) &&
    !(branch?.startsWith(MERGE_QUEUE_REF_PREFIX) ?? false)
  );
}

export async function populateEmptySchema(
  ctx: ClonePreviewContext,
  replayed: boolean
): Promise<void> {
  if (ctx.vibeEnvironment) {
    console.log(
      `↪ ${ctx.schema} is a vibe environment; it starts empty and is never cloned from public (ISS-12056)`
    );
    return;
  }
  if (isCloneFirstSchema(ctx.schema, ctx.branch)) {
    await buildPreviewOnClone(ctx, replayed);
    return;
  }
  if (isPreviewSchema(ctx.schema)) {
    console.log(
      `↪ Merge-queue ref ${ctx.branch} — skipping preview data clone; schema starts empty by design (ISS-5285)`
    );
    return;
  }
  await ctx.deps.cloneDataFromPublic(ctx.databaseUrl, ctx.schema);
}

async function buildPreviewOnClone(
  ctx: ClonePreviewContext,
  replayed: boolean
): Promise<void> {
  try {
    if (!replayed) {
      await migrateToPublicLevel(ctx);
    }
    await ctx.deps.cloneDataFromPublic(ctx.databaseUrl, ctx.schema);
  } catch (error) {
    await dropUnbuiltSchema(ctx);
    throw error;
  }
  const url = await ctx.postCloneUrl();
  if (
    !(await ctx.deps.probePreviewSchemaAtHead(url, ctx.schema, ctx.readers))
  ) {
    await migrateRest(ctx, url);
  }
}

async function dropUnbuiltSchema(ctx: ClonePreviewContext): Promise<void> {
  if (isVibeEnvironmentSchema(ctx.schema, ctx.branch)) {
    return;
  }
  try {
    await ctx.deps.dropSchema(await ctx.postCloneUrl(), ctx.schema);
    console.warn(
      `↪ Dropped ${ctx.schema} so the next deploy rebuilds it on a fresh clone (ISS-11785)`
    );
  } catch (error) {
    console.error(
      `⚠️ Could not drop ${ctx.schema} after its build failed; drop it before the next deploy or it will read as built: ${
        error instanceof Error ? error.message : String(error)
      }`
    );
  }
}

function migrateToPublicLevel(ctx: ClonePreviewContext): Promise<boolean> {
  const { recorder } = ctx;
  let gateOutcome: SerializeLockOutcome | null = null;
  return ctx.deps.withMigrationSerializeLock(
    {
      databaseUrl: ctx.databaseUrl,
      onContended: ctx.serializeMode,
      budgetMs: ctx.serializeBudgetMs,
      onOutcome: (outcome, waitMs) => {
        gateOutcome = outcome;
        recorder.setGate(outcome, waitMs);
      },
    },
    async () => {
      try {
        await replayToPublicLevel(ctx, gateOutcome, () =>
          recorder.markMigrateStart()
        );
        recorder.setMigrateExecutor(MigrateExecutor.SqlReplay);
        return true;
      } finally {
        recorder.markMigrateDone();
      }
    }
  );
}

async function migrateRest(ctx: ClonePreviewContext, url: string) {
  const { schema, deps, readers, recorder } = ctx;
  await deps.withMigrationSerializeLock(
    {
      databaseUrl: url,
      onContended: ctx.serializeMode,
      budgetMs: ctx.serializeBudgetMs,
      onOutcome: (outcome, waitMs) => recorder.setGate(outcome, waitMs),
    },
    async () => {
      await deps.prestampSkippableMigrationsViaSql(url, schema, {
        ...readers,
        freshSchema: false,
      });
      recorder.markMigrateStart();
      recorder.setMigrateExecutor(MigrateExecutor.PrismaCli);
      try {
        return await deps.runMigrate(
          url,
          schema,
          ctx.branch,
          { onAttempts: (attempt) => recorder.setAttempts(attempt) },
          deps.prismaCli,
          PreviewResetMode.Never
        );
      } finally {
        recorder.markMigrateDone();
      }
    }
  );
}

export async function replayResetSchema(
  ctx: ClonePreviewContext,
  gateOutcome: SerializeLockOutcome | null
): Promise<void> {
  try {
    await replayToPublicLevel(ctx, gateOutcome, () => undefined);
  } catch (error) {
    await dropUnbuiltSchema(ctx);
    throw error;
  }
}

async function replayToPublicLevel(
  ctx: ClonePreviewContext,
  gateOutcome: SerializeLockOutcome | null,
  onReplayStart: () => void
): Promise<void> {
  const { databaseUrl, schema, deps, readers } = ctx;
  if (gateOutcome !== MigrateGateOutcome.Acquired) {
    throw new Error(
      `${schema}: the serialize gate was not held, so public's migrations cannot be replayed into it (ISS-11785)`
    );
  }
  await deps.prestampSkippableMigrationsViaSql(databaseUrl, schema, {
    ...readers,
    freshSchema: true,
  });
  onReplayStart();
  if (
    !(await deps.replayPendingMigrationsViaSql(databaseUrl, schema, {
      ...readers,
      appliedInSchema: PUBLIC_SCHEMA,
    }))
  ) {
    throw new Error(
      `${schema}: the replay of public's migrations did not complete (ISS-11785)`
    );
  }
}

export async function withPreviewBuildLock<T>(
  gate: MigrationPipelineDeps["withMigrationSerializeLock"],
  target: {
    databaseUrl: string;
    schema: string | null;
    branch: string | undefined;
    budgetMs?: number;
  },
  fn: () => Promise<T>
): Promise<T> {
  const { schema } = target;
  if (!(schema && isCloneFirstSchema(schema, target.branch))) {
    return fn();
  }
  let result!: T;
  await gate(
    {
      databaseUrl: target.databaseUrl,
      lockKey: previewBuildLockKey(schema),
      onContended: "skip",
      budgetMs: target.budgetMs,
    },
    async () => {
      result = await fn();
      return true;
    }
  );
  return result;
}

export function previewBuildLockKey(schema: string): number {
  return (
    PREVIEW_BUILD_LOCK_KEY_BASE +
    createHash("sha256").update(schema).digest().readUInt32BE(0)
  );
}

const PREVIEW_BUILD_LOCK_KEY_BASE = 11_785 * 2 ** 32;
