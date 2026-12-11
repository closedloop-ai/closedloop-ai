import { AsyncLocalStorage } from "node:async_hooks";
import { Signer } from "@aws-sdk/rds-signer";
import { PrismaPg } from "@prisma/adapter-pg";
import pg from "pg";
import {
  gateDbAcquisitions,
  withDbAcquisitionBudget,
} from "./acquisition-budget";
import {
  hasAmbientTransactionOptionObserver,
  reportAmbientTransactionOptionDiscard,
} from "./ambient-transaction-observer";
import { createRdsCredentialsProvider } from "./aws-credentials";
import { PrismaClient } from "./generated/client";
import type {
  TransactionClient,
  TransactionIsolationLevel,
} from "./generated/internal/prismaNamespace";
import { keys } from "./keys";
import {
  DB_POOL_ACQUIRE_TIMEOUT_MS,
  DB_POOL_MAX_DATABASE_URL_DEFAULT,
  DB_POOL_MAX_IAM,
  DB_QUERY_TIMEOUT_MS,
  DB_TRANSACTION_MAX_WAIT_MS,
} from "./pool-config";
import {
  withAcquisitionWait,
  withoutAcquisitionLimit,
} from "./pool-reachability";
import { instrumentPool } from "./pool-telemetry";
import { formatSearchPath, resolveSchemaName } from "./schema-utils";
import {
  classifyDatabaseTransport,
  isLocalhostUrl,
  resolveSslOption,
} from "./scripts/db-utils";
import { createServerGlobalSlot } from "./server-global-slot";
import { boundTransactionStatements } from "./statement-deadline";
import { retryAcquisitionsWhileUnreachable } from "./unreachable-retry";

// biome-ignore lint/performance/noBarrelFile: re-exporting Prisma client types
export * from "./generated/client";
export type { TransactionClient } from "./generated/internal/prismaNamespace";

export {
  type PoolTelemetryMetric,
  type PoolTelemetrySample,
  type PoolTelemetrySink,
  setPoolTelemetrySink,
} from "./pool-telemetry";

/**
 * Execute a database operation with an initialized Prisma client.
 *
 * @param fn - Callback receiving the initialized PrismaClient. Can be sync or async.
 * @returns The result of the callback function.
 *
 * @example
 * // Simple query
 * const users = await withDb(db => db.user.findMany());
 *
 * @example
 * // Query with parameters
 * const user = await withDb(db =>
 *   db.user.findUnique({ where: { id: userId } })
 * );
 *
 * @example
 * // Multiple operations (not transactional - use withDb.tx for transactions)
 * const [users, projects] = await withDb(async db => {
 *   const users = await db.user.findMany();
 *   const projects = await db.project.findMany();
 *   return [users, projects];
 * });
 */
export async function withDb<T>(
  fn: (db: TransactionClient) => Promise<T> | T
): Promise<T> {
  const tx = als.getStore()?.tx;
  if (tx) {
    return fn(tx);
  }

  const db = await getDatabase();

  return await withDbAcquisitionBudget(async () => await fn(db));
}

export function getDatabaseTransportPosture() {
  return classifyDatabaseTransport({
    databaseUrl: process.env.DATABASE_URL,
    pgHost: process.env.PGHOST,
    pgUser: process.env.PGUSER,
    allowInsecureSsl: process.env.ALLOW_INSECURE_SSL === "1",
  });
}

/**
 * Execute multiple database operations within a transaction.
 *
 * Wraps operations in a Prisma interactive transaction, ensuring all operations
 * either succeed together or roll back on failure.
 *
 * @param fn - Callback receiving a transaction client. Must be async.
 * @returns The result of the callback function.
 *
 * @example
 * // Create related records atomically
 * const { user, profile } = await withDb.tx(async tx => {
 *   const user = await tx.user.create({ data: { email } });
 *   const profile = await tx.profile.create({
 *     data: { userId: user.id, name }
 *   });
 *   return { user, profile };
 * });
 *
 * @example
 * // Update with optimistic locking pattern
 * await withDb.tx(async tx => {
 *   const artifact = await tx.artifact.findUniqueOrThrow({
 *     where: { id }
 *   });
 *   await tx.artifact.update({
 *     where: { id, version: artifact.version },
 *     data: { content, version: artifact.version + 1 }
 *   });
 * });
 *
 * @param options - Optional Prisma interactive-transaction options. Use
 *   `timeout` to raise the default 5s limit for long-running transactions (e.g.
 *   large cascade deletes), `maxWait` to bound how long to wait for a
 *   connection, and `isolationLevel` to force a stronger snapshot than the
 *   default READ COMMITTED — e.g. `RepeatableRead` so a set of reads share one
 *   MVCC snapshot and cannot observe a row a concurrent commit relinked between
 *   them (ISS-4669), nor disagree about a page and its total because a row was
 *   inserted or deleted between the two reads (ISS-4576). `timeout`/`maxWait`
 *   are ignored when already inside an
 *   ambient transaction (the callback simply joins it) — correct in production,
 *   where the outer budget governs, but it silently collapses a per-chunk
 *   transaction boundary a test believes it covers, so the discard is reported
 *   to `observeAmbientTransactionOptionDiscards` observers (ISS-11104) and the
 *   `autoRollbackTransaction` harness fails the case rather than staying green
 *   over a boundary that never existed. `isolationLevel` is
 *   NOT silently dropped: joining an ambient transaction that was opened at a
 *   weaker level (the default READ COMMITTED) would give the caller a snapshot
 *   that does not satisfy the guarantee it asked for — the exact undercount /
 *   double-count ISS-4669 closes — so requesting an `isolationLevel` while an
 *   ambient transaction is active throws (fail closed) rather than returning a
 *   silently-wrong result. Callers needing that snapshot must be the outermost
 *   transaction (or the ambient one must already provide it).
 */
withDb.tx = async <T>(
  fn: (tx: TransactionClient) => Promise<T>,
  options?: {
    maxWait?: number;
    timeout?: number;
    isolationLevel?: TransactionIsolationLevel;
  }
): Promise<T> => {
  const tx = als.getStore()?.tx;
  if (tx) {
    if (options?.isolationLevel) {
      throw new Error(
        `withDb.tx: cannot honor isolationLevel="${options.isolationLevel}" inside an ambient transaction — the outer transaction's isolation is fixed at BEGIN and may be weaker. Run this read as the outermost transaction, or open the ambient transaction at the required level.`
      );
    }

    if (
      (options?.maxWait !== undefined || options?.timeout !== undefined) &&
      hasAmbientTransactionOptionObserver()
    ) {
      reportAmbientTransactionOptionDiscard({
        discarded: { maxWait: options.maxWait, timeout: options.timeout },
        stack: new Error("withDb.tx ambient join").stack,
      });
    }
    return fn(tx);
  }

  const db = await getDatabase();
  const maxWait = options?.maxWait ?? DB_TRANSACTION_MAX_WAIT_MS;
  // Prisma stops waiting for the connection at `maxWait` without cancelling
  // the acquisition, so the acquisition stops retrying then too (ISS-10819).
  // The limit covers the transaction's own connection, not the work inside it.
  return await withDbAcquisitionBudget(
    async () =>
      await withAcquisitionWait(
        maxWait,
        async () =>
          await db.$transaction(
            (tx) => withoutAcquisitionLimit(() => als.run({ tx }, fn, tx)),
            { ...options, maxWait }
          )
      )
  );
};

withDb.inTransaction = (): boolean => als.getStore() !== undefined;

const als = new AsyncLocalStorage<{ tx: TransactionClient }>();

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | null;
  pool: pg.Pool | null;
  signer: Signer | null;
};

async function getDatabase(): Promise<PrismaClient> {
  if (globalForPrisma.prisma) {
    return globalForPrisma.prisma;
  }

  const schemaBootstrapHook = schemaBootstrapSlot.read();
  if (schemaBootstrapHook) {
    await schemaBootstrapHook();
  }

  const pool = getPool();
  const schema = resolveSchemaName({
    pgSchema: keys().PGSCHEMA,
    vercelEnv: process.env.VERCEL_ENV,
    vercelGitCommitRef: process.env.VERCEL_GIT_COMMIT_REF,
  });
  const adapter = boundTransactionStatements(
    new PrismaPg(pool, schema ? { schema } : undefined)
  );
  globalForPrisma.prisma = new PrismaClient({ adapter });

  return globalForPrisma.prisma;
}

function getSigner(): Signer {
  if (globalForPrisma.signer) {
    return globalForPrisma.signer;
  }

  const env = keys();

  if (!(env.PGHOST && env.PGUSER && env.AWS_REGION)) {
    throw new Error(
      "Missing required IAM credentials: PGHOST, PGUSER, AWS_REGION"
    );
  }

  globalForPrisma.signer = new Signer({
    hostname: env.PGHOST,
    port: Number(env.PGPORT || "5432"),
    username: env.PGUSER,
    region: env.AWS_REGION,
    credentials: createRdsCredentialsProvider({
      roleArn: env.AWS_ROLE_ARN,
      region: env.AWS_REGION,
    }),
  });

  return globalForPrisma.signer;
}

function getPool(): pg.Pool {
  if (globalForPrisma.pool) {
    return globalForPrisma.pool;
  }

  const env = keys();
  const schema = resolveSchemaName({
    pgSchema: env.PGSCHEMA,
    vercelEnv: process.env.VERCEL_ENV,
    vercelGitCommitRef: process.env.VERCEL_GIT_COMMIT_REF,
  });
  const searchPath =
    schema && schema.length > 0 ? formatSearchPath(schema) : null;

  if (env.DATABASE_URL) {
    const url = new URL(env.DATABASE_URL);
    const isLocalhost = isLocalhostUrl(url);

    const sslmode = url.searchParams.get("sslmode");
    url.searchParams.delete("sslmode");

    globalForPrisma.pool = new pg.Pool({
      connectionString: url.toString(),
      ssl: resolveSslOption({
        isLocalhost,
        sslmode,
        allowInsecure: process.env.ALLOW_INSECURE_SSL === "1",
      }),
      max: DB_POOL_MAX_DATABASE_URL_DEFAULT,

      connectionTimeoutMillis: DB_POOL_ACQUIRE_TIMEOUT_MS,
      // Shared with the IAM branch below (ISS-14878).
      query_timeout: DB_QUERY_TIMEOUT_MS,
      ...(searchPath ? { options: `-c search_path=${searchPath}` } : {}),
    });
  } else {
    const signer = getSigner();

    globalForPrisma.pool = new pg.Pool({
      host: env.PGHOST,
      port: Number(env.PGPORT || "5432"),
      database: env.PGDATABASE || "app",
      user: env.PGUSER,

      password: async () => signer.getAuthToken(),

      ssl: resolveSslOption({
        isLocalhost: false,
        sslmode: null,
        allowInsecure: process.env.ALLOW_INSECURE_SSL === "1",
      }),

      max: DB_POOL_MAX_IAM,

      connectionTimeoutMillis: DB_POOL_ACQUIRE_TIMEOUT_MS,

      idleTimeoutMillis: 2 * 60 * 1000,
      // A statement on a connection whose server vanished otherwise waits for
      // the platform to kill the request (ISS-14878).
      query_timeout: DB_QUERY_TIMEOUT_MS,
      ...(searchPath ? { options: `-c search_path=${searchPath}` } : {}),
    });
  }

  // Retry innermost, then gate, then instrument, all before the pool escapes
  // this function: no acquisition can bypass any of them. One permit spans an
  // acquisition's retries (ISS-10819), and telemetry's timer spans the permit
  // wait and the retries, so `db_pool_acquire_wait` still measures the caller's
  // whole wait for a connection (FEA-3300 / ISS-8431). Emits nothing until a
  // sink is registered. Only the IAM branch retries `28000`.
  return instrumentPool(
    gateDbAcquisitions(
      retryAcquisitionsWhileUnreachable(globalForPrisma.pool, {
        retryAuthFailures: !env.DATABASE_URL,
      })
    )
  );
}

export type SchemaBootstrapHook = () => Promise<void>;

const schemaBootstrapSlot = createServerGlobalSlot<SchemaBootstrapHook>(
  "closedloop.database.schemaBootstrapHook"
);

export function setSchemaBootstrapHook(hook: SchemaBootstrapHook | null): void {
  schemaBootstrapSlot.set(hook);
}
