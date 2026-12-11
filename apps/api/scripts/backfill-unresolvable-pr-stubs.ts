import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import {
  applyStampBackfill,
  revertStampBackfill,
  summarizeUnresolvableStubs,
} from "./backfill-unresolvable-pr-stubs-queries";
import {
  reportPopulation,
  reportRealizedStep,
  reportRevert,
} from "./backfill-unresolvable-pr-stubs-report";
import { type ScriptOutput, scriptOutput } from "./script-progress-output";

export const BackfillMode = {
  DryRun: "dry_run",
  Apply: "apply",
  Revert: "revert",
} as const;
export type BackfillMode = (typeof BackfillMode)[keyof typeof BackfillMode];

export const UNRESOLVABLE_STUB_MIN_ATTEMPT_AGE_MS = 7 * 24 * 60 * 60 * 1000;

export type RunConfig = {
  mode: BackfillMode;
  minAttemptAgeMs: number;
  revertRunId: string | null;
  limit: number | null;
};

export type BackfillEnv = Partial<NodeJS.ProcessEnv>;

export function resolveRunConfig(env: BackfillEnv): RunConfig {
  const revertRunId = env.REVERT_RUN_ID?.trim() || null;
  const hours = strictPositiveIntEnv(
    "MIN_ATTEMPT_AGE_HOURS",
    env.MIN_ATTEMPT_AGE_HOURS
  );
  return {
    mode: resolveMode(env, revertRunId),
    minAttemptAgeMs: hours
      ? hours * 60 * 60 * 1000
      : UNRESOLVABLE_STUB_MIN_ATTEMPT_AGE_MS,
    revertRunId,
    limit: strictPositiveIntEnv("LIMIT", env.LIMIT),
  };
}

function strictPositiveIntEnv(name: string, value?: string): number | null {
  if (value === undefined || value.trim() === "") {
    return null;
  }
  const parsed = Number(value);
  if (!(Number.isInteger(parsed) && parsed > 0)) {
    throw new Error(`${name} must be a positive integer; got "${value}".`);
  }
  return parsed;
}

function resolveMode(
  env: BackfillEnv,
  revertRunId: string | null
): BackfillMode {
  if (revertRunId) {
    return BackfillMode.Revert;
  }
  return env.DRY_RUN === "0" ? BackfillMode.Apply : BackfillMode.DryRun;
}

async function main(output: ScriptOutput = scriptOutput): Promise<void> {
  const config = resolveRunConfig(process.env);
  if (config.mode === BackfillMode.Revert && config.revertRunId) {
    await reportRevert(
      config.revertRunId,
      await revertStampBackfill(config.revertRunId),
      output
    );
    return;
  }

  const cutoff = new Date(Date.now() - config.minAttemptAgeMs);
  const population = await summarizeUnresolvableStubs(cutoff, config.limit);
  await output.log(
    `Attempt cutoff: ${cutoff.toISOString()} (min age ${config.minAttemptAgeMs / (60 * 60 * 1000)}h), limit ${config.limit ?? "none"}`
  );
  await reportPopulation(population, config.limit, output);

  if (config.mode === BackfillMode.DryRun) {
    await output.log(
      "\nDry run complete. Announce the step above, confirm ISS-8462 / #6214 " +
        "has landed, then set DRY_RUN=0 to execute."
    );
    return;
  }

  const runId = randomUUID();
  const cleared = await applyStampBackfill({
    runId,
    cutoff,
    limit: config.limit,
  });
  await reportRealizedStep(cleared, population.selectedTotal, output);
  await output.log(
    `\nCleared ${cleared.length} stamp(s). Run id ${runId} — revert with ` +
      `REVERT_RUN_ID=${runId}.`
  );
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((error) => {
    scriptOutput
      .error("Unresolvable PR stub backfill failed:", error)
      .finally(() => process.exit(1));
  });
}
