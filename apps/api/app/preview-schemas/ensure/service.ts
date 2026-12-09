import { validateHost } from "@repo/database/scripts/cleanup-preview-schemas-lib";
import { cloneFailureCodeOf } from "@repo/database/scripts/clone-schema";
import {
  type RolledBackRetryFailure,
  rolledBackRetryFailureOf,
  sanitizeOperatorCliOutput,
  sanitizeOperatorMessageFragment,
} from "@repo/database/scripts/migrate-deploy-recovery";
import { isPrismaAdvisoryLockError } from "@repo/database/scripts/migrate-retry";
import {
  cutMigrateRunsAtDeadline,
  flushMigrateTelemetry,
} from "@repo/database/scripts/migrate-telemetry";
import {
  SerializeLockContendedError,
  withMigrationSerializeLock,
} from "@repo/database/scripts/migration-lock";
import { runMigrationPipeline } from "@repo/database/scripts/migration-pipeline";
import type {
  VibeEnvironmentMarker,
  VibeEnvironmentMode,
} from "@repo/database/scripts/vibe-environment";
import { parseError } from "@repo/observability/error";
import { log } from "@repo/observability/log";
import { isTimeoutError, withTimeout } from "@/lib/with-timeout";
import {
  IAM_NOT_CONFIGURED_MESSAGE,
  mintSchemaUrls,
} from "../service/iam-schema-url";
import { EnsureFailureReason } from "./constants";
import {
  applyMigrateRuntimeLayout,
  resolveMigrateRuntimeLayout,
} from "./prisma-runtime-layout";

const PUBLIC_SCHEMA_LABEL = "public";

const HOST_REFUSED_MESSAGE =
  "Refusing to ensure a schema: this deployment is not wired to the allowlisted non-production database host";

export type EnsureSchemaResult =
  | {
      ok: true;
      branch: string;
      schema: string | null;
      invalidIndexes: string[] | null;
      schemaEngineBinary: string | null;
      vibeEnvironment: VibeEnvironmentMarker | null;
      rebuilt: boolean;
    }
  | { ok: false; reason: EnsureFailureReason; message: string };

export async function ensureSchemaAtHead(
  branch: string,
  schema: string | null,
  opts: {
    budgetMs?: number;
    gateBudgetMs?: number;
    vibeEnvironment?: VibeEnvironmentMode;
  } = {}
): Promise<EnsureSchemaResult> {
  const hostError = validateHost({
    pgHost: process.env.PGHOST,
    stagePgHost: process.env.STAGE_PGHOST,
  });
  if (hostError) {
    log.error("[preview-schema-ensure] Refusing: host is not allowlisted", {
      branch,
      schema,
      hostError,
    });
    return {
      ok: false,
      reason: EnsureFailureReason.HostNotAllowed,
      message: HOST_REFUSED_MESSAGE,
    };
  }

  const layoutResult = resolveMigrateRuntimeLayout(process.cwd());
  if (!layoutResult.ok) {
    log.error("[preview-schema-ensure] Prisma runtime layout unresolved", {
      schema,
      reason: layoutResult.reason,
      rootsTried: layoutResult.rootsTried,
    });
    return {
      ok: false,
      reason: EnsureFailureReason.Failed,
      message: layoutResult.reason,
    };
  }
  applyMigrateRuntimeLayout(layoutResult.layout);

  const urls = await mintSchemaUrls(schema);
  if (!urls) {
    return {
      ok: false,
      reason: EnsureFailureReason.Failed,
      message: IAM_NOT_CONFIGURED_MESSAGE,
    };
  }

  log.info("[preview-schema-ensure] Ensuring preview schema at head", {
    branch,
    schema,
    schemaEngineBinary: layoutResult.layout.schemaEngineBinary,
  });

  try {
    const { invalidIndexes, vibeEnvironment, rebuilt } =
      await runPipelineWithinBudget(
        joinInFlightPipeline(schema, opts.vibeEnvironment, () =>
          runMigrationPipeline(
            urls.databaseUrl,
            schema,
            branch,
            {
              prismaCli: {
                cwd: layoutResult.layout.configDir,
                preload: layoutResult.layout.esmResolverEntry,
                migrationsDir: layoutResult.layout.migrationsDir,
              },
              ...(urls.refreshDatabaseUrl
                ? { refreshDatabaseUrl: urls.refreshDatabaseUrl }
                : {}),
              ...failClosedGate(opts.gateBudgetMs),
            },
            vibeEnvironmentRequest(opts.vibeEnvironment)
          )
        ),
        opts.budgetMs
      );

    return {
      ok: true,
      branch,
      schema,
      invalidIndexes:
        invalidIndexes?.map((invalidIndex) => invalidIndex.name) ?? null,
      schemaEngineBinary: layoutResult.layout.schemaEngineBinary,
      vibeEnvironment,
      rebuilt,
    };
  } catch (error) {
    if (isTimeoutError(error, ENSURE_PIPELINE_LABEL)) {
      const cutRuns = cutMigrateRunsAtDeadline(schema);
      log.error("[preview-schema-ensure] Deadline expired mid-migrate", {
        branch,
        schema,
        cutRuns,
      });
      return {
        ok: false,
        reason: EnsureFailureReason.TimedOut,
        message: sanitizeOperatorMessageFragment(
          `${parseError(error)}. The migration is STILL RUNNING and holds the serialize lock${
            opts.gateBudgetMs === undefined
              ? " — do not retry until it is known to have finished."
              : ". This request's gate fails closed, so a retry waits for that lock or is refused with nothing applied."
          }`
        ),
      };
    }

    if (isLockContention(error)) {
      return contendedResult(branch, schema, error);
    }

    return failedResult(branch, schema, error);
  } finally {
    await flushMigrateTelemetry();
  }
}

type PipelineResult = Awaited<ReturnType<typeof runMigrationPipeline>>;

const ENSURE_PIPELINE_LABEL = "preview schema ensure";

function runPipelineWithinBudget<T>(
  work: Promise<T>,
  budgetMs: number | undefined
): Promise<T> {
  if (budgetMs === undefined) {
    return work;
  }
  return withTimeout(work, budgetMs, ENSURE_PIPELINE_LABEL);
}

const inFlightPipelines = new Map<string, Promise<PipelineResult>>();

const PUBLIC_SCHEMA_KEY = "public";

function joinInFlightPipeline(
  schema: string | null,
  vibeEnvironment: VibeEnvironmentMode | undefined,
  start: () => Promise<PipelineResult>
): Promise<PipelineResult> {
  const key = `${schema ?? PUBLIC_SCHEMA_KEY}${vibeEnvironment === undefined ? "" : `:vibe:${vibeEnvironment}`}`;
  const existing = inFlightPipelines.get(key);
  if (existing) {
    log.info("[preview-schema-ensure] Joining an in-flight migrate", {
      schema,
    });
    return existing;
  }

  const attempt = start();
  inFlightPipelines.set(key, attempt);
  attempt
    .catch(() => {})
    .finally(() => {
      if (inFlightPipelines.get(key) === attempt) {
        inFlightPipelines.delete(key);
      }
    });
  return attempt;
}

export function resetInFlightPipelinesForTests(): void {
  inFlightPipelines.clear();
}

function failClosedGate(gateBudgetMs: number | undefined) {
  if (gateBudgetMs === undefined) {
    return {};
  }
  return {
    withMigrationSerializeLock: (
      gate: Parameters<typeof withMigrationSerializeLock>[0],
      fn: () => Promise<boolean>
    ) =>
      withMigrationSerializeLock(
        { ...gate, onContended: "skip-on-timeout", budgetMs: gateBudgetMs },
        fn
      ),
  };
}

function isLockContention(error: unknown): boolean {
  if (error instanceof SerializeLockContendedError) {
    return true;
  }
  return (
    isPrismaAdvisoryLockError(error) && rolledBackRetryFailureOf(error) === null
  );
}

function contendedResult(
  branch: string,
  schema: string | null,
  error: unknown
): EnsureSchemaResult {
  const message = sanitizeOperatorMessageFragment(parseError(error));
  const cliOutput = sanitizeOperatorCliOutput(error);
  log.warn("[preview-schema-ensure] Migration lock not free within budget", {
    branch,
    schema,
    error: message,
  });
  return {
    ok: false,
    reason: EnsureFailureReason.Contended,
    message: `Could not migrate schema "${schema ?? PUBLIC_SCHEMA_LABEL}": the migration lock was not free within this request's budget, so nothing was applied and a retry is safe. ${message}${
      cliOutput ? `\n${cliOutput}` : ""
    }`,
  };
}

function failedResult(
  branch: string,
  schema: string | null,
  error: unknown
): EnsureSchemaResult {
  const message = sanitizeOperatorMessageFragment(parseError(error));
  const cliOutput = sanitizeOperatorCliOutput(error);
  const rolledBack = rolledBackRetryFailureOf(error);
  const cloneErrorCode = cloneFailureCodeOf(error);
  log.error("[preview-schema-ensure] Migration pipeline failed", {
    branch,
    schema,
    error: message,
    ...(cliOutput ? { cliOutput } : {}),
    ...(cloneErrorCode ? { cloneErrorCode } : {}),
    ...(rolledBack ? { rolledBackMigration: rolledBack.migrationName } : {}),
  });
  return {
    ok: false,
    reason: EnsureFailureReason.Failed,
    message: `Failed to ensure schema "${schema ?? PUBLIC_SCHEMA_LABEL}": ${message}${
      cliOutput ? `\n${cliOutput}` : ""
    }${rolledBack ? describeRolledBackRecovery(rolledBack) : ""}`,
  };
}

function describeRolledBackRecovery(
  rolledBack: RolledBackRetryFailure
): string {
  const originalCliOutput = sanitizeOperatorCliOutput(rolledBack.originalError);
  const original = sanitizeOperatorMessageFragment(
    `This was the retry after migration "${rolledBack.migrationName}" failed and was resolved as rolled back, so that migration may have committed part of its DDL. Original failure: ${parseError(rolledBack.originalError)}`
  );
  return `\n${original}${originalCliOutput ? `\n${originalCliOutput}` : ""}`;
}

function vibeEnvironmentRequest(mode: VibeEnvironmentMode | undefined): {
  vibeEnvironment?: VibeEnvironmentMode;
} {
  return mode === undefined ? {} : { vibeEnvironment: mode };
}
