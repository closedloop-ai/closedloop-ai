import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { withDb } from "../index";
import { DB_ACQUISITION_BUDGET_MAX } from "../pool-config";
import { createCountingPool, readWithRelations } from "./support/counting-pool";

const globalForPrisma = globalThis as unknown as {
  prisma: unknown;
  pool: unknown;
  signer: unknown;
};

type FakeTx = { id: string };

let previousPrisma: unknown;

beforeEach(() => {
  previousPrisma = globalForPrisma.prisma;
  globalForPrisma.prisma = {
    $transaction: (fn: (tx: FakeTx) => Promise<unknown>) =>
      fn({ id: "outer-tx" }),
  };
});

afterEach(() => {
  globalForPrisma.prisma = previousPrisma;
});

describe("withDb acquisition budget wiring", () => {
  const WIDE_INCLUDE_EDGES = 10;

  it("bounds a relation-bearing read run inside withDb", async () => {
    const { pool, state } = createCountingPool();

    await withDb(() => readWithRelations(pool, WIDE_INCLUDE_EDGES));

    expect(state.handedOut).toBe(WIDE_INCLUDE_EDGES + 1);
    expect(state.peak).toBe(DB_ACQUISITION_BUDGET_MAX);
  });

  it("bounds a relation-bearing read run inside withDb.tx", async () => {
    const { pool, state } = createCountingPool();

    await withDb.tx(() => readWithRelations(pool, WIDE_INCLUDE_EDGES));

    expect(state.peak).toBe(DB_ACQUISITION_BUDGET_MAX);
  });

  it("has a nested withDb join the outer budget rather than open a second", async () => {
    const { pool, state } = createCountingPool();

    await withDb(() =>
      Promise.all([
        withDb(() => readWithRelations(pool, 6)),
        withDb(() => readWithRelations(pool, 6)),
        withDb(() => readWithRelations(pool, 6)),
      ])
    );

    expect(state.handedOut).toBe(21);
    expect(state.peak).toBe(DB_ACQUISITION_BUDGET_MAX);
  });

  it("keeps the budget in scope for a synchronous callback's returned promise", async () => {
    const { pool, state } = createCountingPool();

    await withDb(() => readWithRelations(pool, WIDE_INCLUDE_EDGES));

    expect(state.peak).toBe(DB_ACQUISITION_BUDGET_MAX);
  });
});
