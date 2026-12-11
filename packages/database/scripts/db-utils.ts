import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import tls from "node:tls";
import { TextDecoder } from "node:util";
import {
  DbHealthAuthMode,
  DbHealthCheckStatus,
  DbHealthHostType,
  DbHealthSource,
  DbHealthSslMode,
  type DbHealthTransportCheck,
  DbHealthTransportError,
} from "@repo/api/src/types/db-health";
import pg from "pg";
import { z } from "zod";
import { AWS_RDS_CA_BUNDLE } from "./rds-ca-bundle";

export type SslOption =
  | false
  | { rejectUnauthorized: boolean; ca?: string | string[] };

const VERIFIED_SSL_CA: readonly string[] = [
  ...tls.rootCertificates,
  AWS_RDS_CA_BUNDLE,
];

const LOCALHOST_HOSTNAMES: ReadonlySet<string> = new Set([
  "localhost",
  "127.0.0.1",
  "::1",
  "[::1]",
]);

const RDS_HOST_SUFFIXES = [
  ".rds.amazonaws.com",
  ".rds.amazonaws.com.cn",
] as const;

export function isLocalhostUrl(url: URL): boolean {
  return LOCALHOST_HOSTNAMES.has(url.hostname);
}

export function resolveSslOption(opts: {
  isLocalhost: boolean;
  sslmode: string | null;
  allowInsecure: boolean;
}): SslOption {
  if (opts.isLocalhost) {
    return false;
  }
  if (opts.sslmode === "disable") {
    return false;
  }
  if (opts.allowInsecure) {
    return { rejectUnauthorized: false };
  }
  return { rejectUnauthorized: true, ca: [...VERIFIED_SSL_CA] };
}

export function classifyDatabaseTransport(input: {
  databaseUrl?: string | null;
  pgHost?: string | null;
  pgUser?: string | null;
  allowInsecureSsl?: boolean;
}): DbHealthTransportCheck {
  if (input.databaseUrl) {
    return classifyDatabaseUrlTransport(
      input.databaseUrl,
      input.allowInsecureSsl === true
    );
  }

  if (input.pgHost && input.pgUser) {
    const hostType = classifyHostType(input.pgHost);
    const sslMode = classifySslMode({
      hostType,
      sslmode: null,
      allowInsecureSsl: input.allowInsecureSsl === true,
    });

    return buildTransportCheck({
      source: DbHealthSource.PgHostIam,
      authMode: DbHealthAuthMode.Iam,
      hostType,
      sslMode,
    });
  }

  return buildUnknownTransportCheck();
}

export function createSslClient(
  databaseUrl: string,
  opts: SqlClientOptions = {}
) {
  const url = new URL(databaseUrl);
  const isLocalhost = isLocalhostUrl(url);
  const sslmode = url.searchParams.get("sslmode");
  url.searchParams.delete("sslmode");

  const ssl = resolveSslOption({
    isLocalhost,
    sslmode,
    allowInsecure: opts.allowInsecure ?? false,
  });

  return new pg.Client({
    connectionString: url.toString(),
    ssl,
    ...(opts.connectionTimeoutMillis === undefined
      ? {}
      : { connectionTimeoutMillis: opts.connectionTimeoutMillis }),
    ...(opts.queryTimeoutMillis === undefined
      ? {}
      : { query_timeout: opts.queryTimeoutMillis }),
  });
}

export function quoteIdentifier(value: string) {
  return `"${String(value).replace(/"/g, '""')}"`;
}

export const CREATE_INDEX_HEAD_REGEX = /^(create\s+(?:unique\s+)?index)\s+/i;

export const MIN_TIMEOUT_MS = 1000;

export function clampTimeoutMs(
  fixedMs: number,
  budgetMs: number | undefined
): number {
  if (budgetMs === undefined) {
    return fixedMs;
  }
  return Math.max(MIN_TIMEOUT_MS, Math.min(fixedMs, budgetMs));
}

export const PRODUCTION_HOST_PATTERNS: readonly string[] = [
  "example-prod",
  ".prod.",
  "production",
  "prod-",
];

/**
 * Returns the first production pattern contained in the supplied hostname, or
 * `null` when none match.
 *
 * This is a pure function: it takes a plain string and returns a string or
 * null - no side effects, no env-var reads, no process.exit. Callers decide
 * what to do with the result. Matching is a plain substring check against
 * PRODUCTION_HOST_PATTERNS - fail-closed, so it over-rejects rather than
 * under-rejects.
 *
 * @param hostname - The bare hostname string to inspect (no scheme, no port,
 *   no path). Typically `new URL(databaseUrl).hostname`.
 * @returns The first matched pattern string, or `null` if no pattern matched.
 */
export function matchesProductionHostPattern(hostname: string): string | null {
  const normalizedHostname = hostname.toLowerCase();
  for (const pattern of PRODUCTION_HOST_PATTERNS) {
    if (normalizedHostname.includes(pattern)) {
      return pattern;
    }
  }
  return null;
}

function classifyDatabaseUrlTransport(
  databaseUrl: string,
  allowInsecureSsl: boolean
): DbHealthTransportCheck {
  try {
    const url = new URL(databaseUrl);
    const hostType = classifyHostType(url.hostname);
    const sslMode = classifySslMode({
      hostType,
      sslmode: url.searchParams.get("sslmode"),
      allowInsecureSsl,
    });

    return buildTransportCheck({
      source: DbHealthSource.DatabaseUrl,
      authMode: DbHealthAuthMode.Password,
      hostType,
      sslMode,
    });
  } catch {
    return buildUnknownTransportCheck();
  }
}

function classifyHostType(hostname: string): DbHealthHostType {
  const normalizedHostname = hostname.toLowerCase();

  if (LOCALHOST_HOSTNAMES.has(normalizedHostname)) {
    return DbHealthHostType.Localhost;
  }

  if (RDS_HOST_SUFFIXES.some((suffix) => normalizedHostname.endsWith(suffix))) {
    return DbHealthHostType.Rds;
  }

  if (normalizedHostname.length > 0) {
    return DbHealthHostType.Other;
  }

  return DbHealthHostType.Unknown;
}

function classifySslMode(input: {
  hostType: DbHealthHostType;
  sslmode: string | null;
  allowInsecureSsl: boolean;
}): DbHealthSslMode {
  if (input.hostType === DbHealthHostType.Localhost) {
    return DbHealthSslMode.Disabled;
  }

  if (input.sslmode?.toLowerCase() === "disable") {
    return DbHealthSslMode.Disabled;
  }

  if (input.allowInsecureSsl) {
    return DbHealthSslMode.Insecure;
  }

  if (input.hostType === DbHealthHostType.Unknown) {
    return DbHealthSslMode.Unknown;
  }

  return DbHealthSslMode.Verified;
}

function buildTransportCheck(input: {
  source: DbHealthSource;
  authMode: DbHealthAuthMode;
  hostType: DbHealthHostType;
  sslMode: DbHealthSslMode;
}): DbHealthTransportCheck {
  const verifiedRdsTls =
    input.hostType === DbHealthHostType.Rds &&
    input.sslMode === DbHealthSslMode.Verified;

  if (verifiedRdsTls) {
    return {
      status: DbHealthCheckStatus.Ok,
      hostType: input.hostType,
      sslMode: input.sslMode,
      authMode: input.authMode,
      source: input.source,
      verifiedRdsTls,
    };
  }

  return {
    status: DbHealthCheckStatus.Error,
    hostType: input.hostType,
    sslMode: input.sslMode,
    authMode: input.authMode,
    source: input.source,
    verifiedRdsTls,
    error: getTransportError(input.hostType, input.sslMode),
  };
}

function buildUnknownTransportCheck(): DbHealthTransportCheck {
  return {
    status: DbHealthCheckStatus.Error,
    hostType: DbHealthHostType.Unknown,
    sslMode: DbHealthSslMode.Unknown,
    authMode: DbHealthAuthMode.Unknown,
    source: DbHealthSource.Unknown,
    verifiedRdsTls: false,
    error: DbHealthTransportError.UnknownPosture,
  };
}

function getTransportError(
  hostType: DbHealthHostType,
  sslMode: DbHealthSslMode
): DbHealthTransportError {
  if (sslMode === DbHealthSslMode.Disabled) {
    return DbHealthTransportError.TlsDisabled;
  }

  if (sslMode === DbHealthSslMode.Insecure) {
    return DbHealthTransportError.TlsInsecure;
  }

  if (hostType === DbHealthHostType.Unknown) {
    return DbHealthTransportError.UnknownPosture;
  }

  return DbHealthTransportError.NotRds;
}

export type SqlClientOptions = {
  connectionTimeoutMillis?: number;
  queryTimeoutMillis?: number;
  allowInsecure?: boolean;
};

export type SqlClient = {
  connect(): Promise<void>;
  query(text: string, values?: unknown[]): Promise<unknown>;
  end(): Promise<void>;
};

export function createSqlClient(
  databaseUrl: string,
  opts: SqlClientOptions = {}
): SqlClient {
  const client = createSslClient(databaseUrl, opts);
  return {
    connect: async () => {
      await client.connect();
    },
    query: (text, values) => client.query(text, values),
    end: async () => {
      await client.end();
    },
  };
}

export async function endQuietly(client: SqlClient | null): Promise<void> {
  if (!client) {
    return;
  }
  try {
    await client.end();
  } catch {}
}

const MIGRATION_SQL_DECODER = new TextDecoder("utf-8", {
  fatal: true,
  ignoreBOM: true,
});

export function decodeMigrationSql(migrationSqlBytes: Uint8Array): string {
  return MIGRATION_SQL_DECODER.decode(migrationSqlBytes);
}

export function defaultMigrationsDir(): string {
  return join(process.cwd(), "prisma", "migrations");
}

export function readMigrationSql(
  migrationName: string,
  migrationsDir: string = defaultMigrationsDir()
): string {
  const migrationSqlPath = join(migrationsDir, migrationName, "migration.sql");
  try {
    return decodeMigrationSql(readFileSync(migrationSqlPath));
  } catch (error) {
    throw new Error(
      `Could not read migration SQL at ${migrationSqlPath}: ${
        error instanceof Error ? error.message : String(error)
      }`,
      { cause: error }
    );
  }
}

export const MigrationRowSchema = z.object({
  migration_name: z.string(),
  finished_at: z.coerce.date().nullable(),
  rolled_back_at: z.coerce.date().nullable(),
});

export function migrationChecksum(migrationSql: string): string {
  return createHash("sha256").update(migrationSql, "utf8").digest("hex");
}

const CONCURRENTLY_KEYWORD_GLOBAL_REGEX = /\s+concurrently\b/gi;

export function stripConcurrentlyKeyword(sql: string): string {
  return sql.replace(CONCURRENTLY_KEYWORD_GLOBAL_REGEX, " ");
}
