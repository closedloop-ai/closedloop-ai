import { createSqlClient, endQuietly, type SqlClient } from "./db-utils";

export const MIGRATION_SERIALIZE_LOCK_KEY = 30_650_000;

export const PRISMA_MIGRATE_ADVISORY_LOCK_KEY = 72_707_369;

export const MIGRATION_SERIALIZE_LOCK_BUDGET_MS = 300_000;

export const STATEMENT_TIMEOUT_SQLSTATE = "57014";

export type MigrationLockClient = SqlClient;

type MigrationLockLogger = { log: (message: string) => void };

export type SerializeLockContendedMode = "run" | "skip" | "skip-on-timeout";

export type SerializeLockOutcome = "acquired" | "fail_open" | "fail_closed";

export class SerializeLockContendedError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "SerializeLockContendedError";
  }
}

export type MigrationSerializeLockDeps = {
  databaseUrl: string;
  createClient?: (databaseUrl: string) => MigrationLockClient;
  logger?: MigrationLockLogger;
  budgetMs?: number;
  lockKey?: number;
  onContended?: SerializeLockContendedMode;
  onOutcome?: (outcome: SerializeLockOutcome, waitMs: number) => void;
};

function describeGateError(error: unknown): string {
  if (error instanceof Error) {
    const rawCode = (error as Error & { code?: unknown }).code;
    const codeFragment = typeof rawCode === "string" ? ` [${rawCode}]` : "";
    return `${error.message}${codeFragment}`;
  }
  return String(error);
}

export async function withMigrationSerializeLock<T>(
  deps: MigrationSerializeLockDeps,
  fn: () => Promise<T>
): Promise<T> {
  const logger = deps.logger ?? console;
  const budgetMs = deps.budgetMs ?? MIGRATION_SERIALIZE_LOCK_BUDGET_MS;
  const lockKey = deps.lockKey ?? MIGRATION_SERIALIZE_LOCK_KEY;
  const createClient = deps.createClient ?? createSqlClient;
  const onContended = deps.onContended ?? "run";

  const acquireStartedAt = Date.now();
  let client: MigrationLockClient | null = null;
  let acquired = false;
  try {
    client = createClient(deps.databaseUrl);
    await client.connect();
    await client.query("SELECT set_config('statement_timeout', $1, false)", [
      String(budgetMs),
    ]);
    logger.log("[migration-lock] waiting for serialize lock");
    await client.query("SELECT pg_advisory_lock($1::bigint)", [lockKey]);
    acquired = true;
    logger.log("[migration-lock] acquired serialize lock");
    notifyGateOutcome(
      deps.onOutcome,
      "acquired",
      Date.now() - acquireStartedAt
    );
  } catch (error) {
    await endQuietly(client);
    if (
      onContended === "skip" ||
      (onContended === "skip-on-timeout" && isStatementTimeoutCancel(error))
    ) {
      notifyGateOutcome(
        deps.onOutcome,
        "fail_closed",
        Date.now() - acquireStartedAt
      );
      logger.log(
        `[migration-lock] serialize lock contended — skipping (fail-closed): ${describeGateError(error)}`
      );
      throw new SerializeLockContendedError(describeGateError(error), {
        cause: error,
      });
    }
    notifyGateOutcome(
      deps.onOutcome,
      "fail_open",
      Date.now() - acquireStartedAt
    );
    logger.log(
      `[migration-lock] proceeding WITHOUT serialize lock: ${describeGateError(error)}`
    );
    return await fn();
  }

  try {
    return await fn();
  } finally {
    if (acquired && client) {
      try {
        await client.query("SELECT pg_advisory_unlock($1::bigint)", [lockKey]);
      } catch {}
    }
    await endQuietly(client);
  }
}

function notifyGateOutcome(
  onOutcome: MigrationSerializeLockDeps["onOutcome"],
  outcome: SerializeLockOutcome,
  waitMs: number
): void {
  if (!onOutcome) {
    return;
  }
  try {
    onOutcome(outcome, waitMs);
  } catch {}
}

function isStatementTimeoutCancel(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === STATEMENT_TIMEOUT_SQLSTATE
  );
}
