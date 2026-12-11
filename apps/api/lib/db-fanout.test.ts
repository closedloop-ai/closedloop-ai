import {
  createDbAcquisitionBudget,
  withDbAcquisitionBudget,
} from "@repo/database/acquisition-budget";
import {
  DB_ACQUISITION_BUDGET_MAX,
  DB_POOL_MAX_DATABASE_URL_DEFAULT,
  DB_POOL_MAX_IAM,
} from "@repo/database/pool-config";
import { describe, expect, it } from "vitest";
import {
  createCountingPool,
  readWithRelations,
} from "./__tests__/support/counting-pool";
import {
  createDbFanoutLimiter,
  DB_FANOUT_MAX_CONCURRENCY,
  mapWithDbConcurrency,
} from "./db-fanout";

describe("DB_FANOUT_MAX_CONCURRENCY", () => {
  it("spends at most half of the smallest pool", () => {
    const smallestPool = Math.min(
      DB_POOL_MAX_IAM,
      DB_POOL_MAX_DATABASE_URL_DEFAULT
    );

    expect(DB_FANOUT_MAX_CONCURRENCY).toBeLessThanOrEqual(smallestPool / 2);
  });

  it("stays above 1 so bounding does not serialize the fan-out", () => {
    expect(DB_FANOUT_MAX_CONCURRENCY).toBeGreaterThan(1);
  });

  it("resolves to 5 — the bound #2892 set by hand for the incident path", () => {
    expect(DB_FANOUT_MAX_CONCURRENCY).toBe(5);
  });
});

function trackPeak() {
  const state = { inFlight: 0, peak: 0 };
  const run = async <T>(value: T): Promise<T> => {
    state.inFlight += 1;
    state.peak = Math.max(state.peak, state.inFlight);
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    state.inFlight -= 1;
    return value;
  };
  return { run, state };
}

describe("mapWithDbConcurrency", () => {
  const ITEM_COUNT = DB_FANOUT_MAX_CONCURRENCY * 2 + 2;
  const items = Array.from({ length: ITEM_COUNT }, (_, i) => i);

  it("bounds peak in-flight to DB_FANOUT_MAX_CONCURRENCY", async () => {
    const { run, state } = trackPeak();

    await mapWithDbConcurrency(items, (item) => run(item));

    expect(state.peak).toBeLessThanOrEqual(DB_FANOUT_MAX_CONCURRENCY);
    expect(state.peak).toBeGreaterThan(1);
  });

  it("processes every item exactly once", async () => {
    const seen: number[] = [];

    await mapWithDbConcurrency(items, async (item) => {
      await Promise.resolve();
      seen.push(item);
      return item;
    });

    expect(seen).toHaveLength(ITEM_COUNT);
    expect([...seen].sort((a, b) => a - b)).toEqual(items);
  });

  it("preserves input order in the result regardless of settle order", async () => {
    const result = await mapWithDbConcurrency(items, async (item) => {
      await new Promise((resolve) => setTimeout(resolve, ITEM_COUNT - item));
      return item * 2;
    });

    expect(result).toEqual(items.map((item) => item * 2));
  });

  it("passes the index to the mapper", async () => {
    const result = await mapWithDbConcurrency(["a", "b", "c"], (item, index) =>
      Promise.resolve(`${index}:${item}`)
    );

    expect(result).toEqual(["0:a", "1:b", "2:c"]);
  });

  it("is fail-fast: a rejecting item propagates rather than being swallowed", async () => {
    await expect(
      mapWithDbConcurrency(items, (item) =>
        item === 3 ? Promise.reject(new Error("boom")) : Promise.resolve(item)
      )
    ).rejects.toThrow("boom");
  });

  it("returns an empty array for empty input without invoking the mapper", async () => {
    let calls = 0;

    const result = await mapWithDbConcurrency([], () => {
      calls += 1;
      return Promise.resolve(null);
    });

    expect(result).toEqual([]);
    expect(calls).toBe(0);
  });

  it("shares one concurrency budget across sibling fan-outs when given a limiter", async () => {
    const { run, state } = trackPeak();
    const limiter = createDbFanoutLimiter();

    await Promise.all([
      mapWithDbConcurrency(items, (item) => run(item), limiter),
      mapWithDbConcurrency(items, (item) => run(item), limiter),
    ]);

    expect(state.peak).toBeLessThanOrEqual(DB_FANOUT_MAX_CONCURRENCY);
  });

  it("stacks to 2x when sibling fan-outs each build their own limiter", async () => {
    const { run, state } = trackPeak();

    await Promise.all([
      mapWithDbConcurrency(items, (item) => run(item)),
      mapWithDbConcurrency(items, (item) => run(item)),
    ]);

    expect(state.peak).toBeGreaterThan(DB_FANOUT_MAX_CONCURRENCY);
    expect(state.peak).toBeLessThanOrEqual(DB_FANOUT_MAX_CONCURRENCY * 2);
  });
});

describe("mapWithDbConcurrency connection budget (ISS-8431)", () => {
  const RELATION_EDGES = 10;
  const ITEM_COUNT = DB_FANOUT_MAX_CONCURRENCY * 2 + 2;
  const items = Array.from({ length: ITEM_COUNT }, (_, i) => i);
  const SATURATING_EDGES = DB_ACQUISITION_BUDGET_MAX * 2;

  it("bounds peak connections when every mapped call carries an include tree", async () => {
    const { pool, state } = createCountingPool();

    await mapWithDbConcurrency(items, () =>
      readWithRelations(pool, RELATION_EDGES)
    );

    expect(state.peak).toBeLessThanOrEqual(DB_ACQUISITION_BUDGET_MAX);
    expect(state.peak).toBeGreaterThan(1);
  });

  it("still bounds connections when the mapped calls are already limited to one", async () => {
    const { pool, state } = createCountingPool();

    await mapWithDbConcurrency([0], () =>
      readWithRelations(pool, DB_POOL_MAX_DATABASE_URL_DEFAULT + 5)
    );

    expect(state.peak).toBeLessThanOrEqual(DB_ACQUISITION_BUDGET_MAX);
  });

  it("the same fan-out is unbounded in connections without the budget", async () => {
    const { pool, state } = createCountingPool();

    await Promise.all(
      items
        .slice(0, DB_FANOUT_MAX_CONCURRENCY)
        .map(() => readWithRelations(pool, RELATION_EDGES))
    );

    expect(state.peak).toBe(DB_FANOUT_MAX_CONCURRENCY * (RELATION_EDGES + 1));
    expect(state.peak).toBeGreaterThan(DB_POOL_MAX_DATABASE_URL_DEFAULT);
  });

  it("stacks to N x the budget across sibling fan-outs with no outer scope", async () => {
    const { pool, state } = createCountingPool();
    const limiter = createDbFanoutLimiter();

    await Promise.all([
      mapWithDbConcurrency(
        items,
        () => readWithRelations(pool, SATURATING_EDGES),
        limiter
      ),
      mapWithDbConcurrency(
        items,
        () => readWithRelations(pool, SATURATING_EDGES),
        limiter
      ),
    ]);

    expect(state.peak).toBe(DB_ACQUISITION_BUDGET_MAX * 2);
    expect(state.peak).toBeGreaterThanOrEqual(DB_POOL_MAX_DATABASE_URL_DEFAULT);
  });

  it("collapses sibling fan-outs onto one budget when wrapped in a single scope", async () => {
    const { pool, state } = createCountingPool();
    const limiter = createDbFanoutLimiter();

    await withDbAcquisitionBudget(
      async () =>
        await Promise.all([
          mapWithDbConcurrency(
            items,
            () => readWithRelations(pool, SATURATING_EDGES),
            limiter
          ),
          mapWithDbConcurrency(
            items,
            () => readWithRelations(pool, SATURATING_EDGES),
            limiter
          ),
        ]),
      createDbAcquisitionBudget()
    );

    expect(state.peak).toBe(DB_ACQUISITION_BUDGET_MAX);
  });

  it("shares one connection budget across a fan-out's mapped calls", async () => {
    const { pool, state } = createCountingPool();

    await mapWithDbConcurrency(items, () => readWithRelations(pool, 3));

    expect(state.peak).toBeLessThanOrEqual(DB_ACQUISITION_BUDGET_MAX);
  });
});
