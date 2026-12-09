import { PrismaPg } from "@prisma/adapter-pg";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient } from "../../generated/client";
import {
  boundTransactionStatements,
  withStatementDeadline,
} from "../../statement-deadline";

describe.skipIf(!process.env.DATABASE_URL)(
  "statement deadline against Postgres (ISS-14706)",
  () => {
    let pool: pg.Pool;
    let prisma: PrismaClient;

    beforeAll(() => {
      pool = new pg.Pool({
        connectionString: process.env.DATABASE_URL,
        max: 2,
      });
      prisma = new PrismaClient({
        adapter: boundTransactionStatements(new PrismaPg(pool)),
      });
    });

    afterAll(async () => {
      await prisma.$disconnect();
      await pool.end();
    });

    it("arms each statement with the time left until the deadline", async () => {
      const shown = await prisma.$transaction(
        async (tx) =>
          await withStatementDeadline(Date.now() + 20_000, async () => {
            const [row] = await tx.$queryRaw<
              { statement_timeout: string }[]
            >`SHOW statement_timeout`;
            return row?.statement_timeout;
          }),
        { timeout: 30_000 }
      );

      expect(shown).toMatch(SHOWN_TIMEOUT);
    });

    it("cancels the second of two concurrent reads at the deadline", async () => {
      const read = prisma.$transaction(
        async (tx) =>
          await withStatementDeadline(Date.now() + 1500, async () => {
            await Promise.all([
              tx.$queryRaw`SELECT pg_sleep(1)::text`,
              tx.$queryRaw`SELECT pg_sleep(1)::text`,
            ]);
          }),
        { timeout: 30_000 }
      );

      await expect(read).rejects.toThrow(CANCELED);
    });
  }
);

const SHOWN_TIMEOUT = /^(?:19\d{3}ms|20s)$/;
const CANCELED = /statement timeout/i;
