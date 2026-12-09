import type { Pool, PoolClient } from "pg";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createDbAcquisitionBudget,
  gateDbAcquisitions,
  withDbAcquisitionBudget,
} from "../acquisition-budget";
import { DB_ACQUISITION_BUDGET_MAX } from "../pool-config";

type BudgetModule = typeof import("../acquisition-budget");

const BUDGET_STORAGE_KEY = Symbol.for(
  "closedloop.database.acquisitionBudgetStorage"
);

const RELATION_EDGES = DB_ACQUISITION_BUDGET_MAX * 2;

afterEach(() => {
  vi.resetModules();
});

function createUngatedCountingPool() {
  const state = { inFlight: 0, peak: 0 };
  const pool = {
    on: () => pool,
    connect: async (): Promise<PoolClient> => {
      state.inFlight += 1;
      state.peak = Math.max(state.peak, state.inFlight);
      await Promise.resolve();
      let released = false;
      return {
        release: () => {
          if (!released) {
            released = true;
            state.inFlight -= 1;
          }
        },
      } as unknown as PoolClient;
    },
  };
  return { pool: pool as unknown as Pool, state };
}

async function readWithRelations(pool: Pool, relationEdges: number) {
  await Promise.all(
    Array.from({ length: relationEdges + 1 }, async () => {
      const client = await pool.connect();
      await Promise.resolve();
      client.release();
    })
  );
}

async function loadSecondModuleCopy(): Promise<BudgetModule> {
  vi.resetModules();
  return await import("../acquisition-budget");
}

describe("acquisition budget across bundler-emitted module copies", () => {
  it("bounds a scope opened by a second copy against a pool gated by the first", async () => {
    const { pool, state } = createUngatedCountingPool();

    gateDbAcquisitions(pool);

    const copyB = await loadSecondModuleCopy();

    copyB.gateDbAcquisitions(pool);

    await copyB.withDbAcquisitionBudget(
      () => readWithRelations(pool, RELATION_EDGES),
      copyB.createDbAcquisitionBudget()
    );

    expect(state.peak).toBe(DB_ACQUISITION_BUDGET_MAX);
  });

  it("bounds a scope opened by the first copy against a pool gated by the second", async () => {
    const { pool, state } = createUngatedCountingPool();

    const copyB = await loadSecondModuleCopy();
    copyB.gateDbAcquisitions(pool);

    await withDbAcquisitionBudget(
      () => readWithRelations(pool, RELATION_EDGES),
      createDbAcquisitionBudget()
    );

    expect(state.peak).toBe(DB_ACQUISITION_BUDGET_MAX);
  });

  it("registers the storage in a process-wide slot both copies read", async () => {
    const holder = globalThis as typeof globalThis & Record<symbol, unknown>;
    const registered = holder[BUDGET_STORAGE_KEY];

    expect(typeof registered).toBe("function");

    const copyB = await loadSecondModuleCopy();
    const { pool, state } = createUngatedCountingPool();
    copyB.gateDbAcquisitions(pool);

    expect(holder[BUDGET_STORAGE_KEY]).toBe(registered);

    await withDbAcquisitionBudget(
      () => readWithRelations(pool, RELATION_EDGES),
      createDbAcquisitionBudget()
    );

    expect(state.peak).toBe(DB_ACQUISITION_BUDGET_MAX);
  });

  it("still passes acquisitions through when no copy has an open scope", async () => {
    const { pool, state } = createUngatedCountingPool();
    const copyB = await loadSecondModuleCopy();
    copyB.gateDbAcquisitions(pool);

    await readWithRelations(pool, RELATION_EDGES);

    expect(state.peak).toBe(RELATION_EDGES + 1);
  });
});
