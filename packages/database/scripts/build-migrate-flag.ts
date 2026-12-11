const BUILD_MIGRATE_ENABLED_VAR = "BUILD_MIGRATE_ENABLED";

const BUILD_MIGRATE_DISABLED_VALUES = new Set(["0", "false", "no", "off"]);

export type BuildMigrateSkipLineInput = {
  schema: string | null;
  env?: NodeJS.ProcessEnv;
};

export function isBuildMigrateEnabled(
  env: NodeJS.ProcessEnv = process.env
): boolean {
  const raw = env[BUILD_MIGRATE_ENABLED_VAR];
  return (
    raw === undefined ||
    !BUILD_MIGRATE_DISABLED_VALUES.has(raw.trim().toLowerCase())
  );
}

/**
 * One structured line naming why the build did not migrate. This is what the
 * Phase-4 verification gate reads out of the build log to prove a build made no
 * `:5432` traffic. It reached Datadog through the Vercel log drain until
 * ISS-12796 deleted the drain on 2026-10-21.
 *
 * Deliberately NOT a `migrate_deploy` telemetry event: that contract's `outcome`
 * is the terminal state of a run that actually happened, and its rows are what
 * the P1002 concurrency and hold-cost queries count. A skip is not a run, so
 * emitting one would inflate every one of those queries.
 *
 * Both severity keys are explicit because Datadog reserves `status`, while
 * `level` keeps this line compatible with the shared logger's output contract.
 */
export function formatBuildMigrateSkipLine({
  schema,
  env = process.env,
}: BuildMigrateSkipLineInput): string {
  return JSON.stringify({
    level: "info",
    status: "info",
    message: "build_migrate_skipped",
    reason: `${BUILD_MIGRATE_ENABLED_VAR}=${env[BUILD_MIGRATE_ENABLED_VAR]}`,
    schema,
    vercel_env: env.VERCEL_ENV ?? null,
    git_ref: env.VERCEL_GIT_COMMIT_REF ?? null,
    deployment_id: env.VERCEL_DEPLOYMENT_ID ?? null,
  });
}
