import {
  DbHealthAuthMode,
  DbHealthCheckStatus,
  DbHealthHostType,
  DbHealthSource,
  DbHealthSslMode,
  DbHealthTransportError,
} from "@repo/api/src/types/db-health";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDatabaseTransportPosture, withDb } from "../index";
import {
  DB_POOL_ACQUIRE_TIMEOUT_MS,
  DB_POOL_MAX_DATABASE_URL_DEFAULT,
  DB_POOL_MAX_IAM,
  DB_POOL_UNREACHABLE_RETRY_DELAY_MS,
  DB_QUERY_TIMEOUT_MS,
} from "../pool-config";
import {
  createSchemaUrlMinter,
  readIamAuthConfig,
} from "../scripts/iam-database-url";

const ENV_KEYS = [
  "ALLOW_INSECURE_SSL",
  "AWS_REGION",
  "AWS_ROLE_ARN",
  "DATABASE_URL",
  "PGDATABASE",
  "PGHOST",
  "PGPORT",
  "PGSCHEMA",
  "PGUSER",
] as const;

const mocks = vi.hoisted(() => {
  const poolConfigs: unknown[] = [];
  const connectFailures: Error[] = [];

  // this file, including the TLS assertions below. `Client` is pg-pool's client
  // class, which the unreachable retry extends to see handshakes (ISS-10819).
  class MockPool {
    options: { max: number };

    Client = class {
      connect(): void {
        // This mock hands out clients from `connect` without a handshake.
      }
    };

    totalCount = 0;

    idleCount = 0;

    waitingCount = 0;

    constructor(config: unknown) {
      poolConfigs.push(config);

      const max = (config as { max?: number } | undefined)?.max;
      this.options = { max: max || 10 };
    }

    on() {
      return this;
    }

    connect(cb?: (err: unknown, client: unknown, done: () => void) => void) {
      const failure = connectFailures.shift();
      if (failure && typeof cb !== "function") {
        return Promise.reject(failure);
      }
      const client = { release: () => undefined };
      if (typeof cb === "function") {
        cb(null, client, () => undefined);
        return;
      }
      return Promise.resolve(client);
    }
  }

  class MockPrismaPg {
    pool: unknown;

    options: unknown;

    constructor(pool: unknown, options?: unknown) {
      this.pool = pool;
      this.options = options;
    }
  }

  class MockPrismaClient {
    adapter: unknown;

    constructor(options: { adapter: unknown }) {
      this.adapter = options.adapter;
    }
  }

  const oidcCredentials = { accessKeyId: "AKIA-OIDC-ONLY" };
  const chainCredentials = { accessKeyId: "AKIA-CHAIN-ONLY" };

  return {
    getAuthToken: vi.fn(async () => "iam-token"),
    poolConfigs,
    connectFailures,
    signerConfigs: [] as { credentials: () => Promise<unknown> }[],
    oidcCredentials,
    chainCredentials,
    awsCredentialsProvider: vi.fn(() => async () => oidcCredentials),
    defaultProvider: vi.fn(() => async () => chainCredentials),
    MockPool,
    MockPrismaClient,
    MockPrismaPg,
  };
});

vi.mock("pg", () => ({
  default: {
    Pool: mocks.MockPool,
  },
}));

vi.mock("@prisma/adapter-pg", () => ({
  PrismaPg: mocks.MockPrismaPg,
}));

vi.mock("../generated/client", () => ({
  PrismaClient: mocks.MockPrismaClient,
}));

vi.mock("@vercel/functions/oidc", () => ({
  awsCredentialsProvider: mocks.awsCredentialsProvider,
}));

vi.mock("@aws-sdk/credential-provider-node", () => ({
  defaultProvider: mocks.defaultProvider,
}));

vi.mock("@aws-sdk/rds-signer", () => ({
  Signer: class MockSigner {
    constructor(config: { credentials: () => Promise<unknown> }) {
      mocks.signerConfigs.push(config);
    }

    getAuthToken = mocks.getAuthToken;
  },
}));

describe("withDb runtime pool TLS policy", () => {
  let savedEnv: Partial<Record<(typeof ENV_KEYS)[number], string | undefined>>;

  beforeEach(() => {
    mocks.poolConfigs.length = 0;
    mocks.signerConfigs.length = 0;
    mocks.getAuthToken.mockClear();
    savedEnv = Object.fromEntries(
      ENV_KEYS.map((key) => [key, process.env[key]])
    );
    resetDatabaseGlobals();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    mocks.connectFailures.length = 0;
    for (const key of ENV_KEYS) {
      const value = savedEnv[key];
      if (value === undefined) {
        Reflect.deleteProperty(process.env, key);
      } else {
        process.env[key] = value;
      }
    }
    resetDatabaseGlobals();
    vi.clearAllMocks();
  });

  it("passes verified TLS with CA material to the IAM pool branch", async () => {
    Reflect.deleteProperty(process.env, "DATABASE_URL");
    Reflect.deleteProperty(process.env, "ALLOW_INSECURE_SSL");
    process.env.AWS_REGION = "us-east-1";
    process.env.AWS_ROLE_ARN = "arn:aws:iam::123456789012:role/test";
    process.env.PGDATABASE = "app";
    process.env.PGHOST = "db.example.rds.amazonaws.com";
    process.env.PGPORT = "5432";
    process.env.PGUSER = "app_user";

    let capturedDb: unknown;
    await withDb((db) => {
      capturedDb = db;
      return null;
    });

    expect(capturedDb).toBeInstanceOf(mocks.MockPrismaClient);
    expect(mocks.poolConfigs).toHaveLength(1);
    expect(mocks.poolConfigs[0]).toEqual(
      expect.objectContaining({
        ssl: expect.objectContaining({ rejectUnauthorized: true }),
      })
    );
    const config = mocks.poolConfigs[0] as {
      ssl: { rejectUnauthorized: boolean; ca?: string[] };
    };
    expect(config.ssl).toEqual(
      expect.objectContaining({ rejectUnauthorized: true })
    );
    const ca = config.ssl.ca;
    expect(Array.isArray(ca)).toBe(true);
    if (!Array.isArray(ca)) {
      throw new Error("expected IAM pool SSL CA list");
    }
    expect(ca.length).toBeGreaterThan(0);
  });

  it("reports DATABASE_URL RDS verified TLS posture", () => {
    process.env.DATABASE_URL =
      "postgresql://user:pass@stage-db.abc123.us-east-1.rds.amazonaws.com:5432/app";
    Reflect.deleteProperty(process.env, "ALLOW_INSECURE_SSL");

    expect(getDatabaseTransportPosture()).toMatchObject({
      status: DbHealthCheckStatus.Ok,
      hostType: DbHealthHostType.Rds,
      sslMode: DbHealthSslMode.Verified,
      authMode: DbHealthAuthMode.Password,
      source: DbHealthSource.DatabaseUrl,
      verifiedRdsTls: true,
    });
  });

  it("reports unknown posture for invalid DATABASE_URL", () => {
    process.env.DATABASE_URL = "not a url";
    Reflect.deleteProperty(process.env, "ALLOW_INSECURE_SSL");

    expect(getDatabaseTransportPosture()).toMatchObject({
      status: DbHealthCheckStatus.Error,
      hostType: DbHealthHostType.Unknown,
      sslMode: DbHealthSslMode.Unknown,
      error: DbHealthTransportError.UnknownPosture,
    });
  });

  it("uses disabled TLS for IPv6 localhost DATABASE_URL pool and posture", async () => {
    process.env.DATABASE_URL = "postgresql://user:pass@[::1]:5432/app";
    Reflect.deleteProperty(process.env, "ALLOW_INSECURE_SSL");

    expect(getDatabaseTransportPosture()).toMatchObject({
      status: DbHealthCheckStatus.Error,
      hostType: DbHealthHostType.Localhost,
      sslMode: DbHealthSslMode.Disabled,
      authMode: DbHealthAuthMode.Password,
      source: DbHealthSource.DatabaseUrl,
      verifiedRdsTls: false,
      error: DbHealthTransportError.TlsDisabled,
    });

    await withDb(() => null);

    expect(mocks.poolConfigs).toHaveLength(1);
    expect(mocks.poolConfigs[0]).toEqual(
      expect.objectContaining({
        ssl: false,
      })
    );
  });

  it("reports PGHOST/IAM insecure posture when ALLOW_INSECURE_SSL is enabled", () => {
    Reflect.deleteProperty(process.env, "DATABASE_URL");
    process.env.ALLOW_INSECURE_SSL = "1";
    process.env.AWS_REGION = "us-east-1";
    process.env.AWS_ROLE_ARN = "arn:aws:iam::123456789012:role/test";
    process.env.PGDATABASE = "app";
    process.env.PGHOST = "stage-db.abc123.us-east-1.rds.amazonaws.com";
    process.env.PGPORT = "5432";
    process.env.PGUSER = "app_user";

    expect(getDatabaseTransportPosture()).toMatchObject({
      status: DbHealthCheckStatus.Error,
      hostType: DbHealthHostType.Rds,
      sslMode: DbHealthSslMode.Insecure,
      authMode: DbHealthAuthMode.Iam,
      source: DbHealthSource.PgHostIam,
      verifiedRdsTls: false,
      error: DbHealthTransportError.TlsInsecure,
    });
  });

  it("builds the IAM pool when AWS_ROLE_ARN is not set", async () => {
    Reflect.deleteProperty(process.env, "DATABASE_URL");
    Reflect.deleteProperty(process.env, "ALLOW_INSECURE_SSL");
    Reflect.deleteProperty(process.env, "AWS_ROLE_ARN");
    process.env.AWS_REGION = "us-east-1";
    process.env.PGDATABASE = "app";
    process.env.PGHOST = "db.example.rds.amazonaws.com";
    process.env.PGPORT = "5432";
    process.env.PGUSER = "app_user";

    let capturedDb: unknown;
    await withDb((db) => {
      capturedDb = db;
      return null;
    });

    expect(capturedDb).toBeInstanceOf(mocks.MockPrismaClient);
    expect(mocks.poolConfigs).toHaveLength(1);
    expect(mocks.poolConfigs[0]).toEqual(
      expect.objectContaining({
        host: "db.example.rds.amazonaws.com",
        user: "app_user",
        max: DB_POOL_MAX_IAM,
      })
    );
  });

  it("agrees with readIamAuthConfig on the ECS task-role shape: no AWS_ROLE_ARN, chain credentials", async () => {
    setIamEnv();
    Reflect.deleteProperty(process.env, "AWS_ROLE_ARN");

    const [poolCredentials, minterCredentials] =
      await signerCredentialsForPoolAndPredicate();

    await expect(poolCredentials()).resolves.toBe(mocks.chainCredentials);
    await expect(minterCredentials()).resolves.toBe(mocks.chainCredentials);
    expect(mocks.awsCredentialsProvider).not.toHaveBeenCalled();
  });

  it("agrees with readIamAuthConfig on the Vercel shape: AWS_ROLE_ARN assumed through OIDC", async () => {
    setIamEnv();
    process.env.AWS_ROLE_ARN = "arn:aws:iam::123456789012:role/test";

    const [poolCredentials, minterCredentials] =
      await signerCredentialsForPoolAndPredicate();

    await expect(poolCredentials()).resolves.toBe(mocks.oidcCredentials);
    await expect(minterCredentials()).resolves.toBe(mocks.oidcCredentials);
    const assumed = {
      roleArn: "arn:aws:iam::123456789012:role/test",
      clientConfig: { region: "us-east-1" },
    };
    expect(mocks.awsCredentialsProvider.mock.calls).toEqual([
      [assumed],
      [assumed],
    ]);
    expect(mocks.defaultProvider).not.toHaveBeenCalled();
  });

  it("configures an explicit ceiling and acquire timeout on the DATABASE_URL pool", async () => {
    process.env.DATABASE_URL = "postgresql://user:pass@localhost:5432/app";
    Reflect.deleteProperty(process.env, "ALLOW_INSECURE_SSL");

    await withDb(() => null);

    expect(mocks.poolConfigs).toHaveLength(1);
    expect(mocks.poolConfigs[0]).toEqual(
      expect.objectContaining({
        max: DB_POOL_MAX_DATABASE_URL_DEFAULT,
        connectionTimeoutMillis: DB_POOL_ACQUIRE_TIMEOUT_MS,
        query_timeout: DB_QUERY_TIMEOUT_MS,
      })
    );
  });

  it("configures an explicit ceiling and two-minute idle timeout on the IAM pool", async () => {
    Reflect.deleteProperty(process.env, "DATABASE_URL");
    Reflect.deleteProperty(process.env, "ALLOW_INSECURE_SSL");
    process.env.AWS_REGION = "us-east-1";
    process.env.AWS_ROLE_ARN = "arn:aws:iam::123456789012:role/test";
    process.env.PGDATABASE = "app";
    process.env.PGHOST = "db.example.rds.amazonaws.com";
    process.env.PGPORT = "5432";
    process.env.PGUSER = "app_user";

    await withDb(() => null);

    expect(mocks.poolConfigs).toHaveLength(1);
    expect(mocks.poolConfigs[0]).toEqual(
      expect.objectContaining({
        max: DB_POOL_MAX_IAM,
        connectionTimeoutMillis: DB_POOL_ACQUIRE_TIMEOUT_MS,
        idleTimeoutMillis: 120_000,
        query_timeout: DB_QUERY_TIMEOUT_MS,
      })
    );
  });

  // ISS-10819: getPool installs the unreachable retry beneath the gate, and
  // only the IAM branch treats 28000 as the auth proxy not answering yet.
  it("retries a 28000 handshake failure on the IAM pool", async () => {
    setIamEnv();
    vi.useFakeTimers();
    // The midpoint of the jittered pause is the measured delay itself.
    vi.spyOn(Math, "random").mockReturnValue(0.5);
    await withDb(() => null);
    mocks.connectFailures.push(authFailure());

    const acquired = builtPool().connect();
    await vi.advanceTimersByTimeAsync(DB_POOL_UNREACHABLE_RETRY_DELAY_MS);

    await expect(acquired).resolves.toEqual(
      expect.objectContaining({ release: expect.any(Function) })
    );
    expect(mocks.connectFailures).toHaveLength(0);
  });

  it("fails a 28000 handshake failure at once on the DATABASE_URL pool", async () => {
    process.env.DATABASE_URL = "postgresql://user:pass@localhost:5432/app";
    Reflect.deleteProperty(process.env, "ALLOW_INSECURE_SSL");
    vi.useFakeTimers();
    await withDb(() => null);
    mocks.connectFailures.push(authFailure());

    await expect(builtPool().connect()).rejects.toMatchObject({
      code: "28000",
    });
  });
});

function builtPool(): { connect: () => unknown } {
  const pool = (globalThis as typeof globalThis & { pool?: unknown }).pool;
  if (!(pool instanceof mocks.MockPool)) {
    throw new Error("expected getPool to have built a pool");
  }
  return pool;
}

function authFailure(): Error {
  return Object.assign(new Error('PAM authentication failed for user "app"'), {
    code: "28000",
  });
}

function resetDatabaseGlobals() {
  const globals = globalThis as typeof globalThis & {
    pool?: unknown;
    prisma?: unknown;
    signer?: unknown;
  };
  globals.pool = null;
  globals.prisma = null;
  globals.signer = null;
}

function setIamEnv() {
  Reflect.deleteProperty(process.env, "DATABASE_URL");
  Reflect.deleteProperty(process.env, "ALLOW_INSECURE_SSL");
  process.env.AWS_REGION = "us-east-1";
  process.env.PGDATABASE = "app";
  process.env.PGHOST = "db.example.rds.amazonaws.com";
  process.env.PGPORT = "5432";
  process.env.PGUSER = "app_user";
}

async function signerCredentialsForPoolAndPredicate() {
  await withDb(() => null);
  const config = readIamAuthConfig(process.env);
  if (!config) {
    throw new Error("readIamAuthConfig reported not configured");
  }
  createSchemaUrlMinter(config);

  const [pool, minter] = mocks.signerConfigs;
  if (!(pool && minter) || mocks.signerConfigs.length !== 2) {
    throw new Error(
      "expected exactly one Signer for the pool and one for the minter"
    );
  }
  return [pool.credentials, minter.credentials] as const;
}
