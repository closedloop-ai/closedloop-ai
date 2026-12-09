import { createSqlClient, endQuietly, type SqlClient } from "./db-utils";

export const PREVIEW_SEED_LOCK_NAMESPACE = 72_707_371;

export const PREVIEW_SEED_LOCK_TIMEOUT_MS = 3000;

export const PREVIEW_SEED_LOCK_CONNECT_TIMEOUT_MS = 10_000;

const LOCK_NOT_AVAILABLE_SQLSTATE = "55P03";
const STATEMENT_TIMEOUT_SQLSTATE = "57014";

export const SeedAdmissionRefusal = {
  Contended: "contended",
  Unavailable: "unavailable",
} as const;
export type SeedAdmissionRefusal =
  (typeof SeedAdmissionRefusal)[keyof typeof SeedAdmissionRefusal];

export type PreviewSeedAdmission<T> =
  | { admitted: true; result: T }
  | { admitted: false; refusal: SeedAdmissionRefusal; detail: string };

export type PreviewSeedAdmissionDeps = {
  databaseUrl: string;
  schema: string;
  createClient?: (databaseUrl: string) => SqlClient;
  lockTimeoutMs?: number;
};

export async function withPreviewSeedAdmission<T>(
  deps: PreviewSeedAdmissionDeps,
  fn: () => Promise<T>
): Promise<PreviewSeedAdmission<T>> {
  const lockTimeoutMs = deps.lockTimeoutMs ?? PREVIEW_SEED_LOCK_TIMEOUT_MS;
  const createClient = deps.createClient ?? defaultLockClient;

  let client: SqlClient | null = null;
  try {
    client = createClient(deps.databaseUrl);
    await client.connect();
    await client.query("SELECT set_config('lock_timeout', $1, false)", [
      `${lockTimeoutMs}ms`,
    ]);
    await client.query("SELECT pg_advisory_lock($1, hashtext($2))", [
      PREVIEW_SEED_LOCK_NAMESPACE,
      deps.schema,
    ]);
  } catch (error) {
    await endQuietly(client);
    return {
      admitted: false,
      refusal: classifyAdmissionFailure(error),
      detail: describeAdmissionError(error),
    };
  }

  try {
    return { admitted: true, result: await fn() };
  } finally {
    try {
      await client.query("SELECT pg_advisory_unlock($1, hashtext($2))", [
        PREVIEW_SEED_LOCK_NAMESPACE,
        deps.schema,
      ]);
    } catch {}
    await endQuietly(client);
  }
}

function defaultLockClient(databaseUrl: string): SqlClient {
  return createSqlClient(databaseUrl, {
    connectionTimeoutMillis: PREVIEW_SEED_LOCK_CONNECT_TIMEOUT_MS,
    allowInsecure: false,
  });
}

function classifyAdmissionFailure(error: unknown): SeedAdmissionRefusal {
  const code = (error as { code?: unknown } | null)?.code;
  return code === LOCK_NOT_AVAILABLE_SQLSTATE ||
    code === STATEMENT_TIMEOUT_SQLSTATE
    ? SeedAdmissionRefusal.Contended
    : SeedAdmissionRefusal.Unavailable;
}

function describeAdmissionError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
