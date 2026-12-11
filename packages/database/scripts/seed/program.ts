import { PrismaPg } from "@prisma/adapter-pg";
import pg from "pg";
import type { PrismaClient } from "../../generated/client";
import { isLocalhostUrl, resolveSslOption } from "../db-utils";
import {
  applyBootstrapTarget,
  type BootstrapResult,
  ensureBootstrapUser,
} from "./bootstrap";
import { evaluateSeedGuards, parseSeedCliArgs } from "./cli";
import { resolveSeedConnectionTarget } from "./connection-target";
import {
  detectOrgConflicts,
  SeedOrgPreflightStatus,
} from "./non-empty-org-guard";
import { resolveSeedRunPlan } from "./profiles";
import {
  collectResetVerificationSnapshot,
  countResettableOrgRows,
  formatResetSummary,
  resetOrgData,
  SeedResetFailureReason,
  verifyResetComplete,
} from "./reset";
import { confirmResetIfNeeded } from "./reset-confirmation";
import { assertEffectiveSchema } from "./schema-guard";
import { resolveAuditMode, resolveSeedTarget } from "./target-resolution";

export type SeedProgramSummary = {
  organizationId: string;
  userId: string;
  elapsedMs: number;
};

export type SeedProgramResult = {
  exitCode: 0 | 1;
  summary?: SeedProgramSummary;
  error?: string;
};

export type SeedProgramOptions = {
  argv: readonly string[];
  env: NodeJS.ProcessEnv;
  logger?: Pick<Console, "log" | "warn" | "error">;
};

function redactEmail(email: string): string {
  const at = email.indexOf("@");
  if (at <= 0) {
    return "<redacted>";
  }
  return `<redacted>${email.slice(at)}`;
}

export async function runSeedProgram(
  options: SeedProgramOptions
): Promise<SeedProgramResult> {
  const logger = options.logger ?? console;
  try {
    return await executeSeedProgram({ ...options, logger });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logger.error(`❌ Seed failed: ${message}`);
    return { exitCode: 1, error: message };
  }
}

async function executeSeedProgram({
  argv,
  env,
  logger = console,
}: SeedProgramOptions): Promise<SeedProgramResult> {
  const startedAt = Date.now();
  const cliResult = parseSeedCliArgs([...argv]);
  if (!cliResult.ok) {
    if (cliResult.helpText) {
      logger.log(cliResult.helpText);
    }
    if (cliResult.reason === "help_requested") {
      return { exitCode: 0 };
    }
    const error = `[seed] ERROR ${cliResult.reason}: ${cliResult.message}`;
    logger.error(error);
    return { exitCode: 1, error };
  }

  for (const warning of cliResult.warnings) {
    logger.warn(`[seed] WARN: ${warning}`);
  }

  const guardResult = evaluateSeedGuards({
    profile: cliResult.options.profile,
    allowSharedStage: cliResult.options.allowSharedStage,
    databaseUrl: env.DATABASE_URL,
    pgHost: env.PGHOST,
    stagePgHost: env.STAGE_PGHOST,
    seedAllowRemote: env.SEED_ALLOW_REMOTE,
    resetRequested: cliResult.options.reset.requested,
    seedResetAllowRemote: env.SEED_RESET_ALLOW_REMOTE,
  });
  if (!guardResult.ok) {
    const error = `[seed] ERROR ${guardResult.reason}: ${guardResult.message}`;
    logger.error(error);
    return { exitCode: 1, error };
  }

  const { runSeed } = await import("./index");

  const url = guardResult.url;
  const urlForLocalhostCheck = new URL(url.toString());
  urlForLocalhostCheck.hostname = guardResult.targetHost.toLowerCase();
  const isLocalhost = isLocalhostUrl(urlForLocalhostCheck);

  logger.log(
    `[seed] Initializing PrismaClient for profile=${cliResult.options.profile} targetHostSource=${guardResult.targetHostSource}...`
  );

  const { prisma, pool, targetSchema } = await createSeedPrisma(
    url,
    isLocalhost,
    env
  );

  try {
    await assertEffectiveSchema(prisma, targetSchema);

    let bootstrapResult: BootstrapResult | undefined;
    if (cliResult.options.bootstrapUser) {
      logger.log(
        "[seed] Bootstrapping synthetic user/org (preview precondition)..."
      );
      bootstrapResult = await ensureBootstrapUser(prisma, env);
    }

    logger.log("[seed] Resolving user and organization from database...");

    const effectiveTarget = applyBootstrapTarget(
      cliResult.options.target,
      bootstrapResult
    );
    const target = await resolveSeedTarget(prisma, {
      resetRequested: cliResult.options.reset.requested,
      organizationId: effectiveTarget.organizationId,
      userId: effectiveTarget.userId,
    });

    logger.log(`[seed] Resolved organization: ${target.organizationId}`);
    logger.log(
      `[seed] Resolved user: ${target.userId} (${redactEmail(target.userEmail)})`
    );

    const context = {
      organizationId: target.organizationId,
      userId: target.userId,
    };

    const forceOverwrite = env.SEED_FORCE_OVERWRITE === "1";
    const { conflicts, seedOwnedRows, status } = cliResult.options.reset
      .requested
      ? {
          conflicts: [],
          seedOwnedRows: [],
          status: SeedOrgPreflightStatus.Clean,
        }
      : await detectOrgConflicts(prisma, target.organizationId);

    const auditMode = resolveAuditMode({
      conflicts,
      status,
      forceOverwrite,
    });

    if (conflicts.length > 0 && !forceOverwrite) {
      throw new Error(
        `Refusing to seed: organization ${target.organizationId} already has data:\n` +
          conflicts.map((c) => `   - ${c}`).join("\n") +
          "\n\n" +
          "The seed assumes a near-empty organization (Organization + User row, nothing else).\n" +
          "Running against a non-empty org risks unique-constraint failures and unintended\n" +
          "mutation of real integration metadata.\n\n" +
          "Set SEED_FORCE_OVERWRITE=1 to override — only do this on a disposable database\n" +
          "(staging restore, preview env) where you accept the risk of clobbering data."
      );
    }

    const plan = resolveSeedRunPlan({
      profile: cliResult.options.profile,
      multiplier: cliResult.options.multiplier,
      rngSeed: cliResult.options.rngSeed,
      allowSharedStage: cliResult.options.allowSharedStage,
      auditMode,
      orgPreflight: { conflicts },
      target: {
        organizationId: target.organizationId,
        userId: target.userId,
        source: target.source,
      },
      reset: cliResult.options.reset,
    });

    if (conflicts.length > 0) {
      logger.warn(
        "⚠️  Seeding into non-empty org (SEED_FORCE_OVERWRITE=1 set). Existing rows:\n" +
          conflicts.map((c) => `    - ${c}`).join("\n")
      );
    } else if (seedOwnedRows.length > 0) {
      logger.log(
        "[seed] Existing deterministic seed-owned rows detected; rerunning idempotently."
      );
    }

    if (cliResult.options.reset.requested) {
      const preResetSnapshot = await collectResetVerificationSnapshot(
        prisma,
        target.organizationId
      );
      const preResetSummary = await countResettableOrgRows(
        prisma,
        target.organizationId,
        preResetSnapshot
      );
      await confirmResetIfNeeded({
        force: cliResult.options.reset.force,
        organizationId: target.organizationId,
        userId: target.userId,
        targetSource: target.source,
        profile: cliResult.options.profile,
        totalRows: preResetSummary.totalRows,
      });
      const resetSummary = await resetOrgData(
        prisma,
        target.organizationId,
        plan.profile
      );
      const verification = await verifyResetComplete(
        prisma,
        target.organizationId,
        preResetSnapshot
      );
      if (!verification.ok) {
        throw new Error(
          `${SeedResetFailureReason.ResetVerificationFailed}: ${verification.remaining
            .map(({ name, count }) => `${name}=${count}`)
            .join(", ")}`
        );
      }
      for (const line of formatResetSummary(resetSummary)) {
        logger.log(line);
      }
    }

    await runSeed(prisma, context, plan);

    const elapsedMs = Date.now() - startedAt;
    logger.log(
      `[seed] Summary: seeded data for organizationId=${target.organizationId} userId=${target.userId}`
    );
    logger.log(`[seed] Elapsed time: ${elapsedMs}ms`);
    return {
      exitCode: 0,
      summary: {
        organizationId: target.organizationId,
        userId: target.userId,
        elapsedMs,
      },
    };
  } finally {
    await prisma.$disconnect();
    await pool.end();
  }
}

async function createSeedPrisma(
  url: URL,
  isLocalhost: boolean,
  env: NodeJS.ProcessEnv
): Promise<{
  prisma: PrismaClient;
  pool: pg.Pool;
  targetSchema: string | null;
}> {
  const { PrismaClient } = await import("../../generated/client");

  const { sslmode, targetSchema, searchPath } = resolveSeedConnectionTarget(
    url,
    {
      pgSchema: env.PGSCHEMA,
      vercelEnv: env.VERCEL_ENV,
      vercelGitCommitRef: env.VERCEL_GIT_COMMIT_REF,
    }
  );

  const ssl = resolveSslOption({
    isLocalhost,
    sslmode,
    allowInsecure: env.ALLOW_INSECURE_SSL === "1",
  });

  const pool = new pg.Pool({
    connectionString: url.toString(),
    ssl,
    max: SEED_POOL_MAX_CONNECTIONS,
    ...(searchPath ? { options: `-c search_path=${searchPath}` } : {}),
  });

  const adapter = new PrismaPg(
    pool,
    targetSchema ? { schema: targetSchema } : undefined
  );
  const prisma = new PrismaClient({ adapter });

  return { prisma, pool, targetSchema };
}

const SEED_POOL_MAX_CONNECTIONS = 4;
