import { type SpawnSyncReturns, spawnSync } from "node:child_process";
import { isPreviewSchema } from "./preview-schema";
import type { SeedProgramSummary } from "./seed/program";

export const DEFAULT_PREVIEW_SEED_TIMEOUT_MS = 300_000;

export const PREVIEW_SEED_MAX_BUFFER_BYTES = 64 * 1024 * 1024;

export const PREVIEW_SEED_CLI_ARGS: readonly string[] = [
  "--profile",
  "ci-preview",
  "--bootstrap-user",
];

export const PREVIEW_SEED_ARGS: readonly string[] = [
  "--filter=@repo/database",
  "seed",
  "--",
  ...PREVIEW_SEED_CLI_ARGS,
];

export type PreviewSeedInvocation = {
  command: string;
  args: string[];
  env: NodeJS.ProcessEnv;
  timeoutMs: number;
};

export type PreviewSeedDeps = {
  spawnSyncFn?: typeof spawnSync;
  logger?: Pick<Console, "log" | "warn">;
};

export function previewSeedEnv(
  databaseUrl: string,
  schema: string,
  baseEnv: NodeJS.ProcessEnv = process.env
): NodeJS.ProcessEnv {
  const url = new URL(databaseUrl);
  url.searchParams.delete("schema");
  return {
    ...baseEnv,
    DATABASE_URL: url.toString(),
    PGSCHEMA: schema,
    SEED_ALLOW_REMOTE: "1",
  };
}

export function buildPreviewSeedInvocation(
  databaseUrl: string,
  schema: string,
  baseEnv: NodeJS.ProcessEnv = process.env,
  timeoutMs: number = resolvePreviewSeedTimeoutMs(baseEnv)
): PreviewSeedInvocation {
  return {
    command: "pnpm",
    args: [...PREVIEW_SEED_ARGS],
    env: previewSeedEnv(databaseUrl, schema, baseEnv),
    timeoutMs,
  };
}

export type PreviewSeedInProcessResult =
  | { ran: false; reason: "not_a_preview_schema" }
  | { ran: true; ok: true; summary: SeedProgramSummary }
  | {
      ran: true;
      ok: false;
      error: string;
    };

export async function runPreviewSeedInProcess(
  databaseUrl: string,
  schema: string | null,
  baseEnv: NodeJS.ProcessEnv = process.env,
  logger: Pick<Console, "log" | "warn" | "error"> = console
): Promise<PreviewSeedInProcessResult> {
  if (schema === null || !isPreviewSchema(schema)) {
    return { ran: false, reason: "not_a_preview_schema" };
  }
  const { runSeedProgram } = await import("./seed/program");
  logger.log(`↪ Running seed for preview schema ${schema} (in-process)...`);
  const result = await runSeedProgram({
    argv: PREVIEW_SEED_CLI_ARGS,
    env: previewSeedEnv(databaseUrl, schema, baseEnv),
    logger,
  });
  if (result.exitCode !== 0 || !result.summary) {
    const error = result.error ?? "seed exited without a summary";
    logger.warn(`⚠️  Preview seed failed (non-blocking): ${error}`);
    return { ran: true, ok: false, error };
  }
  return { ran: true, ok: true, summary: result.summary };
}

export function runPreviewSeed(
  databaseUrl: string,
  schema: string | null,
  deps: PreviewSeedDeps = {}
): void {
  if (schema === null || !isPreviewSchema(schema)) {
    return;
  }
  const logger = deps.logger ?? console;
  const spawnSyncFn = deps.spawnSyncFn ?? spawnSync;
  const invocation = buildPreviewSeedInvocation(databaseUrl, schema);

  logger.log(`↪ Running seed for preview schema ${schema}...`);
  const result = spawnSyncFn(invocation.command, invocation.args, {
    stdio: "pipe",
    encoding: "utf8",
    timeout: invocation.timeoutMs,
    maxBuffer: PREVIEW_SEED_MAX_BUFFER_BYTES,
    env: invocation.env,
  });

  if (result.stdout) {
    process.stdout.write(result.stdout);
  }
  if (result.stderr) {
    process.stderr.write(result.stderr);
  }

  const failure = describePreviewSeedFailure(result, invocation.timeoutMs);
  if (failure) {
    logger.warn(`⚠️  Preview seed ${failure} (non-blocking).`);
  }
}

export function describePreviewSeedFailure(
  result: SpawnSyncReturns<string>,
  timeoutMs: number
): string | null {
  const errorCode = (result.error as NodeJS.ErrnoException | undefined)?.code;
  if (errorCode === "ETIMEDOUT") {
    return `timed out after ${timeoutMs}ms`;
  }
  if (result.error) {
    const codeSuffix = errorCode ? ` (${errorCode})` : "";
    return `failed${codeSuffix}: ${result.error.message}`;
  }
  if (result.status !== 0) {
    return `failed with exit code ${result.status ?? "unknown"}`;
  }
  return null;
}

function resolvePreviewSeedTimeoutMs(env: NodeJS.ProcessEnv): number {
  const raw = env.PREVIEW_SEED_TIMEOUT_MS;
  if (raw === undefined) {
    return DEFAULT_PREVIEW_SEED_TIMEOUT_MS;
  }
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0
    ? parsed
    : DEFAULT_PREVIEW_SEED_TIMEOUT_MS;
}
