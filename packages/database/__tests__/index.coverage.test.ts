import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { withDb } from "../index";
import { withStatementDeadline } from "../statement-deadline";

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
  const signerConfigs: unknown[] = [];

  class MockPool {
    options: { max: number };

    totalCount = 0;

    idleCount = 0;

    waitingCount = 0;

    // pg-pool's client class, which the unreachable retry extends (ISS-10819).
    Client = class {
      connect(): void {
        // This mock hands out clients from `connect` without a handshake.
      }
    };

    constructor(config: unknown) {
      poolConfigs.push(config);
      const max = (config as { max?: number } | undefined)?.max;
      this.options = { max: max || 10 };
    }

    on() {
      return this;
    }

    connect(cb?: (err: unknown, client: unknown, done: () => void) => void) {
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

    statements: string[] = [];

    constructor(pool: unknown, options?: unknown) {
      this.pool = pool;
      this.options = options;
    }

    connect() {
      const run = (query: { sql: string }) => {
        this.statements.push(query.sql);
        return Promise.resolve(0);
      };
      const tx = { queryRaw: run, executeRaw: run };
      return Promise.resolve({ startTransaction: () => Promise.resolve(tx) });
    }
  }

  class MockPrismaClient {
    adapter: unknown;

    constructor(options: { adapter: unknown }) {
      this.adapter = options.adapter;
    }
  }

  class MockSigner {
    config: unknown;

    getAuthToken = vi.fn(async () => "iam-token");

    constructor(config: unknown) {
      this.config = config;
      signerConfigs.push(config);
    }
  }

  return {
    poolConfigs,
    signerConfigs,
    MockPool,
    MockPrismaClient,
    MockPrismaPg,
    MockSigner,
  };
});

vi.mock("pg", () => ({
  default: { Pool: mocks.MockPool },
}));

vi.mock("@prisma/adapter-pg", () => ({
  PrismaPg: mocks.MockPrismaPg,
}));

vi.mock("../generated/client", () => ({
  PrismaClient: mocks.MockPrismaClient,
}));

vi.mock("@vercel/functions/oidc", () => ({
  awsCredentialsProvider: vi.fn(() => ({
    accessKeyId: "access-key",
    secretAccessKey: "secret-key",
  })),
}));

vi.mock("@aws-sdk/rds-signer", () => ({
  Signer: mocks.MockSigner,
}));

function resetDatabaseGlobals(
  opts: { keepPool?: boolean; keepSigner?: boolean } = {}
) {
  const globals = globalThis as typeof globalThis & {
    pool?: unknown;
    prisma?: unknown;
    signer?: unknown;
  };
  if (!opts.keepPool) {
    globals.pool = null;
  }
  globals.prisma = null;
  if (!opts.keepSigner) {
    globals.signer = null;
  }
}

describe("index.ts — getDatabase/getPool/getSigner branch coverage", () => {
  let savedEnv: Partial<Record<(typeof ENV_KEYS)[number], string | undefined>>;

  beforeEach(() => {
    mocks.poolConfigs.length = 0;
    mocks.signerConfigs.length = 0;
    savedEnv = Object.fromEntries(
      ENV_KEYS.map((key) => [key, process.env[key]])
    );
    resetDatabaseGlobals();
  });

  afterEach(() => {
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

  it("passes a resolved schema to PrismaPg and the pool's search_path on the DATABASE_URL path", async () => {
    process.env.DATABASE_URL = "postgresql://user:pass@localhost:5432/app";
    process.env.PGSCHEMA = "tenant_one";
    Reflect.deleteProperty(process.env, "ALLOW_INSECURE_SSL");

    let capturedDb: unknown;
    await withDb((db) => {
      capturedDb = db;
      return null;
    });

    const client = capturedDb as InstanceType<typeof mocks.MockPrismaClient>;
    expect(client).toBeInstanceOf(mocks.MockPrismaClient);
    const adapter = client.adapter as InstanceType<typeof mocks.MockPrismaPg>;
    expect(adapter.options).toEqual({ schema: "tenant_one" });
    expect(mocks.poolConfigs[0]).toEqual(
      expect.objectContaining({ options: "-c search_path=tenant_one" })
    );
  });

  it("passes a resolved schema and explicit PGPORT/PGDATABASE overrides on the IAM path", async () => {
    Reflect.deleteProperty(process.env, "DATABASE_URL");
    Reflect.deleteProperty(process.env, "ALLOW_INSECURE_SSL");
    process.env.AWS_REGION = "us-east-1";
    process.env.AWS_ROLE_ARN = "arn:aws:iam::123456789012:role/test";
    process.env.PGDATABASE = "custom_db";
    process.env.PGHOST = "db.example.rds.amazonaws.com";
    process.env.PGPORT = "5433";
    process.env.PGUSER = "app_user";
    process.env.PGSCHEMA = "tenant_two";

    let capturedDb: unknown;
    await withDb((db) => {
      capturedDb = db;
      return null;
    });

    const client = capturedDb as InstanceType<typeof mocks.MockPrismaClient>;
    const adapter = client.adapter as InstanceType<typeof mocks.MockPrismaPg>;
    expect(adapter.options).toEqual({ schema: "tenant_two" });
    expect(mocks.poolConfigs[0]).toEqual(
      expect.objectContaining({
        database: "custom_db",
        port: 5433,
        options: "-c search_path=tenant_two",
      })
    );
    expect(mocks.signerConfigs[0]).toEqual(
      expect.objectContaining({ port: 5433 })
    );
  });

  it("defaults the signer and pool port to 5432 when PGPORT is unset on the IAM path", async () => {
    Reflect.deleteProperty(process.env, "DATABASE_URL");
    Reflect.deleteProperty(process.env, "ALLOW_INSECURE_SSL");
    Reflect.deleteProperty(process.env, "PGPORT");
    process.env.AWS_REGION = "us-east-1";
    process.env.AWS_ROLE_ARN = "arn:aws:iam::123456789012:role/test";
    process.env.PGDATABASE = "app";
    process.env.PGHOST = "db.example.rds.amazonaws.com";
    process.env.PGUSER = "app_user";

    await withDb(() => null);

    expect(mocks.signerConfigs[0]).toEqual(
      expect.objectContaining({ port: 5432 })
    );
    expect(mocks.poolConfigs[0]).toEqual(
      expect.objectContaining({ port: 5432 })
    );
  });

  it("throws when IAM credentials are incomplete (AWS_REGION missing)", async () => {
    Reflect.deleteProperty(process.env, "DATABASE_URL");
    Reflect.deleteProperty(process.env, "AWS_REGION");
    process.env.PGHOST = "db.example.rds.amazonaws.com";
    process.env.PGUSER = "app_user";

    await expect(withDb(() => null)).rejects.toThrow(
      "Missing required IAM credentials: PGHOST, PGUSER, AWS_REGION"
    );
    expect(mocks.signerConfigs).toHaveLength(0);
  });

  it("reuses the cached pool across withDb calls rather than rebuilding it", async () => {
    process.env.DATABASE_URL = "postgresql://user:pass@localhost:5432/app";

    await withDb(() => null);
    expect(mocks.poolConfigs).toHaveLength(1);

    resetDatabaseGlobals({ keepPool: true });

    await withDb(() => null);
    expect(mocks.poolConfigs).toHaveLength(1);
  });

  it("reuses the cached signer across pool rebuilds rather than constructing a second one", async () => {
    Reflect.deleteProperty(process.env, "DATABASE_URL");
    process.env.AWS_REGION = "us-east-1";
    process.env.AWS_ROLE_ARN = "arn:aws:iam::123456789012:role/test";
    process.env.PGHOST = "db.example.rds.amazonaws.com";
    process.env.PGPORT = "5432";
    process.env.PGUSER = "app_user";

    await withDb(() => null);
    expect(mocks.signerConfigs).toHaveLength(1);
    expect(mocks.poolConfigs).toHaveLength(1);

    resetDatabaseGlobals({ keepSigner: true });

    await withDb(() => null);
    expect(mocks.signerConfigs).toHaveLength(1);
    expect(mocks.poolConfigs).toHaveLength(2);
  });

  it("bounds each transaction statement by an enclosing statement deadline (ISS-14706)", async () => {
    process.env.DATABASE_URL = "postgresql://user:pass@localhost:5432/app";

    let capturedDb: unknown;
    await withDb((db) => {
      capturedDb = db;
      return null;
    });
    const client = capturedDb as InstanceType<typeof mocks.MockPrismaClient>;
    const adapter = client.adapter as InstanceType<typeof mocks.MockPrismaPg>;
    const tx = await (await adapter.connect()).startTransaction();
    await withStatementDeadline(Date.now() + 5000, () =>
      tx.queryRaw({ sql: "SELECT 1" })
    );

    expect(adapter.statements).toEqual([
      expect.stringMatching(ARMED_STATEMENT),
      "SELECT 1",
    ]);
  });
});

const ARMED_STATEMENT = /^SET LOCAL statement_timeout = '\d+ms'$/;
