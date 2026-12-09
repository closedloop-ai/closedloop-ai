import {
  createSqlClient,
  endQuietly,
  type SqlClient,
} from "@repo/database/scripts/db-utils";
import { withTimeout } from "@/lib/with-timeout";
import { mintSchemaUrls } from "./iam-schema-url";

const MIGRATOR_CONNECT_TIMEOUT_MS = 10_000;
const MIGRATOR_QUERY_TIMEOUT_MS = 40_000;
const MIGRATOR_TOTAL_TIMEOUT_MS = 40_000;
const MIGRATOR_TIMEOUT_LABEL = "Migrator connection";

export function withMigratorClient<T>(
  fn: (client: SqlClient) => Promise<T>,
  env: NodeJS.ProcessEnv = process.env
): Promise<T> {
  return withTimeout(
    runOnMigratorClient(fn, env),
    MIGRATOR_TOTAL_TIMEOUT_MS,
    MIGRATOR_TIMEOUT_LABEL
  );
}

export const MIGRATOR_NOT_CONFIGURED_MESSAGE =
  "No migrator connection is configured: set the RDS IAM variables (AWS_REGION, PGHOST, MIGRATE_PGUSER or PGUSER, PGDATABASE) or DATABASE_URL";

function offVercelFallbackUrl(env: NodeJS.ProcessEnv): string | undefined {
  return env.VERCEL_ENV ? undefined : env.DATABASE_URL;
}

async function runOnMigratorClient<T>(
  fn: (client: SqlClient) => Promise<T>,
  env: NodeJS.ProcessEnv
): Promise<T> {
  const iamUrls = await mintSchemaUrls(null, env);
  const databaseUrl = iamUrls?.databaseUrl ?? offVercelFallbackUrl(env);
  if (!databaseUrl) {
    throw new Error(MIGRATOR_NOT_CONFIGURED_MESSAGE);
  }

  const client = createSqlClient(databaseUrl, {
    connectionTimeoutMillis: MIGRATOR_CONNECT_TIMEOUT_MS,
    queryTimeoutMillis: MIGRATOR_QUERY_TIMEOUT_MS,
    allowInsecure: false,
  });
  try {
    await client.connect();
    return await fn(client);
  } finally {
    await endQuietly(client);
  }
}
