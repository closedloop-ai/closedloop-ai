import { Signer } from "@aws-sdk/rds-signer";
import { log } from "@repo/observability/log";
import pg from "pg";
import { DocSyncPgAuth, type DocSyncPgConfig } from "../env";
import { errorCode } from "./error-code";

export const PG_POOL_ERROR_EVENT = "doc_sync.pg_pool_error";

export function poolConfig(config: DocSyncPgConfig): pg.PoolConfig {
  return {
    host: config.host,
    port: config.port,
    user: config.user,
    database: config.database,
    password: poolPassword(config),
    ssl: LOCAL_HOSTS.has(config.host) ? false : { rejectUnauthorized: true },
    keepAlive: true,
    connectionTimeoutMillis: CONNECT_TIMEOUT_MS,
    application_name: APPLICATION_NAME,
    max: config.poolMax,
  };
}

export function createPool(config: DocSyncPgConfig): pg.Pool {
  return watchPoolErrors(new pg.Pool(poolConfig(config)));
}

export function createProbePool(config: DocSyncPgConfig): pg.Pool {
  return watchPoolErrors(
    new pg.Pool({
      ...poolConfig(config),
      max: 1,
      query_timeout: PROBE_QUERY_TIMEOUT_MS,
    })
  );
}

export function watchPoolErrors(pool: pg.Pool): pg.Pool {
  pool.on("error", (error) => {
    log.error("Doc sync Postgres pool error", {
      event: PG_POOL_ERROR_EVENT,
      code: errorCode(error),
    });
  });
  return pool;
}

function poolPassword(
  config: DocSyncPgConfig
): string | (() => Promise<string>) {
  if (config.auth === DocSyncPgAuth.Password) {
    return config.password;
  }
  const signer = new Signer({
    hostname: config.host,
    port: config.port,
    username: config.user,
    region: config.region,
  });
  return () => signer.getAuthToken();
}

const LOCAL_HOSTS: ReadonlySet<string> = new Set([
  "localhost",
  "127.0.0.1",
  "::1",
  "[::1]",
]);
const CONNECT_TIMEOUT_MS = 10_000;
const PROBE_QUERY_TIMEOUT_MS = 5000;
const APPLICATION_NAME = "doc-sync";
