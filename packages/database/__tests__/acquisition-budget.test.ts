import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createDbAcquisitionBudget,
  gateDbAcquisitions,
  withDbAcquisitionBudget,
} from "../acquisition-budget";
import {
  DB_ACQUISITION_BUDGET_MAX,
  DB_POOL_ACQUIRE_TIMEOUT_MESSAGE,
  DB_POOL_ACQUIRE_TIMEOUT_MS,
  DB_POOL_MAX_DATABASE_URL_DEFAULT,
} from "../pool-config";
import {
  acquireAndReleaseViaDone,
  createCallbackCountingPool,
  createCountingPool,
  readWithRelations,
} from "./support/counting-pool";

afterEach(() => {
  vi.useRealTimers();
});

describe("gateDbAcquisitions", () => {
  it("does not bound acquisitions outside a budget scope", async () => {
    const { pool, state } = createCountingPool();

    await readWithRelations(pool, 10);

    expect(state.peak).toBe(11);
  });

  it("bounds one relation-bearing read to the budget however wide the include tree", async () => {
    const { pool, state } = createCountingPool();

    await withDbAcquisitionBudget(
      () => readWithRelations(pool, 10),
      createDbAcquisitionBudget()
    );

    expect(state.handedOut).toBe(11);
    expect(state.peak).toBe(DB_ACQUISITION_BUDGET_MAX);
  });

  it("bounds the whole scope, not each read, when reads run concurrently", async () => {
    const { pool, state } = createCountingPool();

    await withDbAcquisitionBudget(
      () =>
        Promise.all([
          readWithRelations(pool, 6),
          readWithRelations(pool, 6),
          readWithRelations(pool, 6),
        ]),
      createDbAcquisitionBudget()
    );

    expect(state.handedOut).toBe(21);
    expect(state.peak).toBe(DB_ACQUISITION_BUDGET_MAX);
  });

  it("is idempotent, so a re-gated pool cannot stack two budgets", async () => {
    const { pool, state } = createCountingPool();
    gateDbAcquisitions(pool);

    await withDbAcquisitionBudget(
      () => readWithRelations(pool, 10),
      createDbAcquisitionBudget()
    );

    expect(state.peak).toBe(DB_ACQUISITION_BUDGET_MAX);
  });

  it("returns the permit when the underlying acquisition fails", async () => {
    const { pool, state, failNext } = createCountingPool();

    await withDbAcquisitionBudget(async () => {
      failNext(new Error("connection refused"));
      await expect(pool.connect()).rejects.toThrow("connection refused");
      await readWithRelations(pool, 10);
    }, createDbAcquisitionBudget());

    expect(state.peak).toBe(DB_ACQUISITION_BUDGET_MAX);
    expect(state.handedOut).toBe(11);
  });

  it("returns the permit for a client the pool removes instead of releasing", async () => {
    const { pool, removeClient } = createCountingPool();
    const budget = createDbAcquisitionBudget(1);

    await withDbAcquisitionBudget(async () => {
      const client = await pool.connect();
      removeClient(client);
      const next = await pool.connect();
      next.release();
    }, budget);

    expect(budget.inUse).toBe(0);
  });

  it("fails, rather than hangs, a caller that holds more connections than the budget", async () => {
    vi.useFakeTimers();
    const { pool } = createCountingPool();

    const held = withDbAcquisitionBudget(
      () =>
        Promise.all(
          Array.from({ length: DB_ACQUISITION_BUDGET_MAX + 1 }, () =>
            pool.connect()
          )
        ),
      createDbAcquisitionBudget()
    );
    const settled = expect(held).rejects.toThrow(
      DB_POOL_ACQUIRE_TIMEOUT_MESSAGE
    );
    await vi.advanceTimersByTimeAsync(DB_POOL_ACQUIRE_TIMEOUT_MS + 1);
    await settled;
  });

  it("fails a starved permit with the message pool telemetry classifies", async () => {
    vi.useFakeTimers();
    const { pool } = createCountingPool();
    const budget = createDbAcquisitionBudget(1);

    const held = await withDbAcquisitionBudget(() => pool.connect(), budget);
    const starved = withDbAcquisitionBudget(() => pool.connect(), budget);
    const rejection = expect(starved).rejects.toThrow(
      DB_POOL_ACQUIRE_TIMEOUT_MESSAGE
    );
    await vi.advanceTimersByTimeAsync(DB_POOL_ACQUIRE_TIMEOUT_MS + 1);
    await rejection;

    held.release();
    expect(budget.inUse).toBe(0);
    expect(budget.waiters).toHaveLength(0);
  });
});

describe("withDbAcquisitionBudget", () => {
  it("joins an ambient budget instead of opening a second one", async () => {
    const { pool, state } = createCountingPool();

    await withDbAcquisitionBudget(
      () =>
        withDbAcquisitionBudget(
          () => readWithRelations(pool, 10),
          createDbAcquisitionBudget()
        ),
      createDbAcquisitionBudget()
    );

    expect(state.peak).toBe(DB_ACQUISITION_BUDGET_MAX);
  });

  it("gates work started by a lazy promise awaited inside the scope", async () => {
    const { pool, state } = createCountingPool();
    const lazy = {
      // biome-ignore lint/suspicious/noThenProperty: modelling PrismaPromise
      then: (resolve: (value: unknown) => void) =>
        readWithRelations(pool, 10).then(resolve),
    };

    await withDbAcquisitionBudget(
      async () => await lazy,
      createDbAcquisitionBudget()
    );

    expect(state.peak).toBe(DB_ACQUISITION_BUDGET_MAX);
  });

  it("clamps a non-finite or sub-1 limit rather than admitting NaN", () => {
    expect(createDbAcquisitionBudget(Number.NaN).limit).toBe(
      DB_ACQUISITION_BUDGET_MAX
    );
    expect(createDbAcquisitionBudget(Number.POSITIVE_INFINITY).limit).toBe(
      DB_ACQUISITION_BUDGET_MAX
    );
    expect(createDbAcquisitionBudget(0).limit).toBe(1);
    expect(createDbAcquisitionBudget(-4).limit).toBe(1);
    expect(createDbAcquisitionBudget(3.7).limit).toBe(3);
  });
});

describe("DB_ACQUISITION_BUDGET_MAX", () => {
  it("spends at most half of the smallest pool", () => {
    expect(DB_ACQUISITION_BUDGET_MAX).toBeLessThanOrEqual(
      DB_POOL_MAX_DATABASE_URL_DEFAULT / 2
    );
  });

  it("stays above 1 so bounding does not serialize relation loading", () => {
    expect(DB_ACQUISITION_BUDGET_MAX).toBeGreaterThan(1);
  });
});

describe("gateDbAcquisitions callback API", () => {
  it("returns the permit when the caller releases through done", async () => {
    const { pool, state } = createCallbackCountingPool();
    const budget = createDbAcquisitionBudget(1);

    await withDbAcquisitionBudget(async () => {
      for (let i = 0; i < 3; i += 1) {
        await acquireAndReleaseViaDone(pool);
      }
    }, budget);

    expect(state.handedOut).toBe(3);
    expect(budget.inUse).toBe(0);
    expect(state.inFlight).toBe(0);
  });

  it("spends one permit when the caller releases through BOTH done and release", async () => {
    const { pool } = createCallbackCountingPool();
    const budget = createDbAcquisitionBudget(2);

    await withDbAcquisitionBudget(
      () =>
        new Promise<void>((resolve, reject) => {
          (
            pool.connect as unknown as (
              cb: (
                err: Error | undefined,
                client: { release: () => void } | undefined,
                done: () => void
              ) => void
            ) => void
          )((err, client, done) => {
            if (err || !client) {
              reject(err ?? new Error("no client"));
              return;
            }
            done();
            client.release();
            resolve();
          });
        }),
      budget
    );

    expect(budget.inUse).toBe(0);
    expect(budget.limit).toBe(2);
  });
});
