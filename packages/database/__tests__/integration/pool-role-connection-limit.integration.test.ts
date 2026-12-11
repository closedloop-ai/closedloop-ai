import { PrismaPg } from "@prisma/adapter-pg";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  gateDbAcquisitions,
  withDbAcquisitionBudget,
} from "../../acquisition-budget";
import { Prisma, PrismaClient } from "../../generated/client";
import {
  DB_POOL_ACQUIRE_TIMEOUT_MS,
  DB_POOL_MAX_IAM,
  DB_QUERY_TIMEOUT_MS,
} from "../../pool-config";
import { isPoolUnreachable } from "../../pool-reachability";
import {
  __resetPoolTelemetryForTests,
  instrumentPool,
  type PoolTelemetrySample,
  type PoolWarning,
  setPoolTelemetrySink,
  setPoolWarningWriter,
} from "../../pool-telemetry";
import { retryAcquisitionsWhileUnreachable } from "../../unreachable-retry";

describe.skipIf(!process.env.DATABASE_URL)(
  "a 53300 at the role's connection limit (integration)",
  () => {
    const rolePrefix = `iss14713_limit_${process.pid}_${Date.now()}`;
    const password = "iss14713-limit";
    let roles = 0;
    let admin: pg.Client;
    let holder: pg.Client;
    let pool: pg.Pool;
    let prisma: PrismaClient;
    let logins = 0;
    let samples: PoolTelemetrySample[] = [];
    let warnings: PoolWarning[] = [];

    beforeAll(async () => {
      admin = new pg.Client({ connectionString: process.env.DATABASE_URL });
      await admin.connect();
    });

    afterAll(async () => {
      await admin?.end();
    });

    beforeEach(async () => {
      __resetPoolTelemetryForTests();
      logins = 0;
      samples = [];
      warnings = [];
      setPoolTelemetrySink((sample) => samples.push(sample));
      setPoolWarningWriter((warning) => warnings.push(warning));

      roles += 1;
      const role = `${rolePrefix}_${roles}`;
      const url = new URL(process.env.DATABASE_URL ?? "");
      const login = {
        host: url.hostname,
        port: Number(url.port || "5432"),
        database: url.pathname.slice(1),
        user: role,
      };
      await admin.query(
        `CREATE ROLE ${role} LOGIN PASSWORD '${password}' CONNECTION LIMIT 1`
      );
      holder = new pg.Client({ ...login, password });
      await holder.connect();

      pool = new pg.Pool({
        ...login,
        password: () => {
          logins += 1;
          return Promise.resolve(password);
        },
        max: DB_POOL_MAX_IAM,
        connectionTimeoutMillis: DB_POOL_ACQUIRE_TIMEOUT_MS,
        query_timeout: DB_QUERY_TIMEOUT_MS,
      });
      instrumentPool(
        gateDbAcquisitions(
          retryAcquisitionsWhileUnreachable(pool, { retryAuthFailures: true })
        )
      );
      prisma = new PrismaClient({ adapter: new PrismaPg(pool) });

      return async () => {
        await prisma.$disconnect();
        await pool.end();
        await holder.end();
        await admin.query(`DROP ROLE IF EXISTS ${role}`);
        __resetPoolTelemetryForTests();
      };
    });

    it("fails a read with P2037 after one refused login, unretried, and emits a 53300 refusal, not a wait", async () => {
      const read = withDbAcquisitionBudget(
        async () =>
          await prisma.organization.findFirst({ select: { id: true } })
      );

      await expect(read).rejects.toBeInstanceOf(
        Prisma.PrismaClientKnownRequestError
      );
      await expect(read).rejects.toMatchObject(refusedByLimit("P2037"));
      expect(observed()).toEqual(REFUSAL_OBSERVED);
    });

    it("fails an interactive transaction with P2037 the same way", async () => {
      const transaction = withDbAcquisitionBudget(
        async () =>
          await prisma.$transaction(async (tx) => await tx.$queryRaw`SELECT 1`)
      );

      await expect(transaction).rejects.toMatchObject(refusedByLimit("P2037"));
      expect(observed()).toEqual(REFUSAL_OBSERVED);
    });

    it("connects through the same pool once the held session ends, so the limit is what refused it", async () => {
      await holder.end();

      const rows = await withDbAcquisitionBudget(
        async () => await prisma.$queryRaw<{ one: number }[]>`SELECT 1 AS one`
      );

      expect(rows).toEqual([{ one: 1 }]);
      expect(logins).toBe(1);
      expect(
        samples.filter((sample) => sample.metric === "db_pool_acquire_refused")
      ).toEqual([]);
    });

    function observed() {
      return {
        logins,
        unreachable: isPoolUnreachable(pool),
        warnings,
        timeouts: samples.filter(
          (sample) => sample.metric === "db_pool_acquire_timeout"
        ),
        waits: samples.filter(
          (sample) => sample.metric === "db_pool_acquire_wait"
        ),
        refusals: samples.filter(
          (sample) => sample.metric === "db_pool_acquire_refused"
        ),
      };
    }
  }
);

const TOO_MANY_CONNECTIONS = "53300";

const REFUSAL_OBSERVED = {
  logins: 1,
  unreachable: false,
  warnings: [],
  timeouts: [],
  waits: [],
  refusals: [
    expect.objectContaining({
      errorCode: TOO_MANY_CONNECTIONS,
      unreachable: false,
      saturated: false,
      permitQueued: false,
    }),
  ],
};

function refusedByLimit(prismaCode: string) {
  return {
    code: prismaCode,
    meta: {
      driverAdapterError: {
        cause: {
          kind: "TooManyConnections",
          originalCode: TOO_MANY_CONNECTIONS,
          originalMessage: expect.stringContaining(
            "too many connections for role"
          ),
        },
      },
    },
  };
}
