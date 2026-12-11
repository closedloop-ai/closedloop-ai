import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { describe, expect, it } from "vitest";
import { getPrismaErrorCode, getPrismaRawQuerySqlState } from "@/lib/db-utils";

const hasDatabase = Boolean(keys().DATABASE_URL);

describe.skipIf(!hasDatabase)("raw-query SQLSTATE envelope (realdb)", () => {
  it("keeps the driver SQLSTATE retrievable from a failed raw query", async () => {
    await withDb(async (db) => {
      const error = await db
        .$executeRawUnsafe('SELECT 1 FROM "iss8556_table_that_does_not_exist"')
        .then(
          () => null,
          (raised: unknown) => raised
        );

      expect(error).not.toBeNull();
      expect(getPrismaErrorCode(error)).toBe("P2010");

      expect(error).toMatchObject({
        meta: { driverAdapterError: { cause: { originalCode: "42P01" } } },
      });
      expect(
        (error as { meta: Record<string, unknown> }).meta
      ).not.toHaveProperty("code");

      expect(getPrismaRawQuerySqlState(error)).toBe("42P01");
    });
  });
});
