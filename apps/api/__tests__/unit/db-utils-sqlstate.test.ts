import { describe, expect, it } from "vitest";
import {
  getPrismaDriverAdapterSqlState,
  getPrismaRawQuerySqlState,
} from "@/lib/db-utils";

function prismaRawQueryError(sqlState: string): Error {
  return Object.assign(new Error("Raw query failed"), {
    code: "P2010",
    meta: {
      code: sqlState,
      message: "canceling statement due to lock timeout",
    },
  });
}

describe("getPrismaRawQuerySqlState", () => {
  it("reads the SQLSTATE from meta.code on a Prisma raw-query error", () => {
    expect(getPrismaRawQuerySqlState(prismaRawQueryError("55P03"))).toBe(
      "55P03"
    );
  });

  it("does not return Prisma's own P2010 wrapper code", () => {
    expect(getPrismaRawQuerySqlState(prismaRawQueryError("57014"))).not.toBe(
      "P2010"
    );
  });

  it("accepts a SQLSTATE surfaced directly on code by other adapters", () => {
    const err = Object.assign(new Error("lock not available"), {
      code: "55P03",
    });
    expect(getPrismaRawQuerySqlState(err)).toBe("55P03");
  });

  it.each(["P2002", "P2010", "P1002"])(
    "ignores Prisma's own error code %s, which also looks like a SQLSTATE",
    (code) => {
      const err = Object.assign(new Error("prisma error"), { code });
      expect(getPrismaRawQuerySqlState(err)).toBeUndefined();
    }
  );

  it("still accepts PostgreSQL's real P0xxx class", () => {
    const err = Object.assign(new Error("raise_exception"), { code: "P0001" });
    expect(getPrismaRawQuerySqlState(err)).toBe("P0001");
  });

  it("returns undefined for errors carrying no code at all", () => {
    expect(getPrismaRawQuerySqlState(new Error("boom"))).toBeUndefined();
  });

  it("returns undefined for non-error values", () => {
    expect(getPrismaRawQuerySqlState(null)).toBeUndefined();
    expect(getPrismaRawQuerySqlState("55P03")).toBeUndefined();
    expect(getPrismaRawQuerySqlState(undefined)).toBeUndefined();
  });

  it("reads the SQLSTATE from the 7.10 driverAdapterError envelope", () => {
    const err = Object.assign(new Error("raw query failed"), {
      code: "P2010",
      meta: {
        driverAdapterError: {
          name: "DriverAdapterError",
          cause: {
            originalCode: "55P03",
            originalMessage: "could not obtain lock on relation",
            kind: "LockNotAvailable",
          },
        },
      },
    });

    expect(getPrismaRawQuerySqlState(err)).toBe("55P03");
  });

  it("prefers meta.code when an adapter still reports the older envelope", () => {
    const err = Object.assign(new Error("raw query failed"), {
      code: "P2010",
      meta: {
        code: "57014",
        driverAdapterError: { cause: { originalCode: "55P03" } },
      },
    });

    expect(getPrismaRawQuerySqlState(err)).toBe("57014");
  });

  it("does not answer for a P2002, which carries the same adapter envelope", () => {
    const p2002 = Object.assign(new Error("Unique constraint failed"), {
      code: "P2002",
      meta: {
        driverAdapterError: { cause: { originalCode: "23505" } },
      },
    });

    expect(getPrismaRawQuerySqlState(p2002)).toBeUndefined();
  });

  it("rejects a non-SQLSTATE value sitting on the legacy meta.code", () => {
    const err = Object.assign(new Error("raw query failed"), {
      code: "P2010",
      meta: {
        code: "UniqueConstraintViolation",
        driverAdapterError: { cause: { originalCode: "55P03" } },
      },
    });

    expect(getPrismaRawQuerySqlState(err)).toBe("55P03");
  });
});

describe("getPrismaDriverAdapterSqlState", () => {
  it("reads the SQLSTATE a model query carries under its own Prisma code", () => {
    const refused = Object.assign(new Error("current transaction is aborted"), {
      code: "P2039",
      meta: {
        modelName: "BranchActivityAtom",
        driverAdapterError: { cause: { originalCode: "25P02" } },
      },
    });

    expect(getPrismaDriverAdapterSqlState(refused)).toBe("25P02");
    expect(getPrismaRawQuerySqlState(refused)).toBeUndefined();
  });

  it("does not answer a Prisma code or a missing envelope", () => {
    const prismaCode = Object.assign(new Error("wrapped"), {
      code: "P2039",
      meta: { driverAdapterError: { cause: { originalCode: "P2010" } } },
    });

    expect(getPrismaDriverAdapterSqlState(prismaCode)).toBeUndefined();
    expect(
      getPrismaDriverAdapterSqlState(
        Object.assign(new Error("expired"), { code: "P2028" })
      )
    ).toBeUndefined();
  });
});
