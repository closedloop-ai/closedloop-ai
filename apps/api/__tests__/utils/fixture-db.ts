import {
  analyzeTables,
  findUnownedTables,
} from "@repo/database/__tests__/test-helpers/planner-fixture";
import {
  formatSearchPath,
  resolveSchemaName,
} from "@repo/database/schema-utils";
import { Client } from "pg";

export function fixtureDatabaseUrl(
  env: NodeJS.ProcessEnv = process.env
): string | undefined {
  return env.MIGRATE_DATABASE_URL || env.DATABASE_URL;
}

export function requireFixtureDatabaseUrl(
  purpose: string,
  env: NodeJS.ProcessEnv = process.env
): string {
  const databaseUrl = fixtureDatabaseUrl(env);
  if (!databaseUrl) {
    throw new Error(
      `DATABASE_URL (or MIGRATE_DATABASE_URL) is required for ${purpose}`
    );
  }
  assertFixtureTargetsRuntimeDatabase(databaseUrl, purpose, env);
  return databaseUrl;
}

/**
 * A connected `pg.Client` on the fixture's own connection, resolving unqualified
 * names in the SAME schema the app under test uses.
 *
 * `withDb`'s pool sets `-c search_path=<schema>` whenever `resolveSchemaName`
 * returns one (`packages/database/index.ts`), from `PGSCHEMA` or a Vercel
 * preview ref. A fixture client left on the server default would then resolve
 * an unqualified table in a DIFFERENT schema — and the cluster guard below
 * cannot catch that, because it compares host and database, which is two of the
 * three things that decide which rows you touch. Latent while the integration
 * tier sets no `PGSCHEMA`, but `withRolledBackFixtureTransaction`'s
 * counterfactual reads `pg_indexes` unqualified and would happily drop another
 * schema's index.
 *
 * `env` supplies the URLs and the schema inputs, so a caller holding an
 * environment it has just rewritten (the per-worker setup, ISS-15064) connects
 * with that one rather than whatever `process.env` holds.
 */
export async function connectFixtureClient(
  purpose: string,
  env: NodeJS.ProcessEnv = process.env
): Promise<Client> {
  const schema = resolveSchemaName({
    pgSchema: env.PGSCHEMA,
    vercelEnv: env.VERCEL_ENV,
    vercelGitCommitRef: env.VERCEL_GIT_COMMIT_REF,
  });
  const client = new Client({
    connectionString: requireFixtureDatabaseUrl(purpose, env),
    ...(schema
      ? { options: `-c search_path=${formatSearchPath(schema)}` }
      : {}),
  });
  await client.connect();
  return client;
}

export async function withFixtureClient<T>(
  purpose: string,
  fn: (client: Client) => Promise<T>,
  env: NodeJS.ProcessEnv = process.env
): Promise<T> {
  const client = await connectFixtureClient(purpose, env);
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

export type FixtureRawClient = {
  $queryRawUnsafe<T>(query: string, ...values: unknown[]): Promise<T>;
  $executeRawUnsafe(query: string, ...values: unknown[]): Promise<number>;
};

export function asFixtureRawClient(client: Client): FixtureRawClient {
  return {
    async $queryRawUnsafe<T>(query: string, ...values: unknown[]): Promise<T> {
      const result = await client.query(query, values);
      return result.rows as T;
    },
    async $executeRawUnsafe(
      query: string,
      ...values: unknown[]
    ): Promise<number> {
      const result = await client.query(query, values);
      return result.rowCount ?? 0;
    },
  };
}

export function withFixtureRawClient<T>(
  purpose: string,
  fn: (client: FixtureRawClient) => Promise<T>
): Promise<T> {
  return withFixtureClient(purpose, (client) => fn(asFixtureRawClient(client)));
}

export function withRolledBackFixtureTransaction<T>(
  purpose: string,
  fn: (client: FixtureRawClient) => Promise<T>
): Promise<T> {
  return withFixtureClient(purpose, async (client) => {
    await client.query("BEGIN");

    const [settled] = await Promise.allSettled([
      (async () => fn(asFixtureRawClient(client)))(),
    ]);
    try {
      await client.query("ROLLBACK");
    } catch (rollbackError) {
      if (settled.status === "fulfilled") {
        throw rollbackError;
      }
    }
    if (settled.status === "rejected") {
      throw settled.reason;
    }
    return settled.value;
  });
}

export async function analyzeOnSeedingConnection(
  client: FixtureRawClient,
  tables: readonly string[],
  purpose: string
): Promise<void> {
  const unowned = await findUnownedTables(client, tables);
  if (unowned.length > 0) {
    throw new Error(
      `ANALYZE for ${purpose} would be skipped: the runtime role does not own ${unowned.join(", ")}. This fixture seeds inside a transaction, so its ANALYZE cannot move to the MIGRATE_DATABASE_URL connection — the corpus is not committed. Commit the corpus in a beforeAll and purge it in an afterAll, or run this suite on a role that owns the tables.`
    );
  }
  await analyzeTables(client, tables);
}

function assertFixtureTargetsRuntimeDatabase(
  fixtureUrl: string,
  purpose: string,
  env: NodeJS.ProcessEnv
): void {
  const runtimeUrl = env.DATABASE_URL;
  if (!runtimeUrl || runtimeUrl === fixtureUrl) {
    return;
  }
  const fixture = describeTarget(
    parseDatabaseUrl(fixtureUrl, "MIGRATE_DATABASE_URL")
  );
  const runtime = describeTarget(parseDatabaseUrl(runtimeUrl, "DATABASE_URL"));
  if (fixture === runtime) {
    return;
  }
  throw new Error(
    `MIGRATE_DATABASE_URL must name the same host and database as DATABASE_URL for ${purpose}; received "${fixture}" and "${runtime}"`
  );
}

function parseDatabaseUrl(value: string, variableName: string): URL {
  try {
    return new URL(value);
  } catch {
    throw new Error(`${variableName} is not a parseable connection URL`);
  }
}

const DEFAULT_POSTGRES_PORT = "5432";

function describeTarget(url: URL): string {
  return `${url.hostname}:${url.port || DEFAULT_POSTGRES_PORT}${url.pathname}`;
}
