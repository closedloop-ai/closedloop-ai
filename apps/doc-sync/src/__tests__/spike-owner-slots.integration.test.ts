import pg from "pg";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createOwnerSlots,
  OWNER_LOCK_CLASS,
  type OwnerSlots,
  type OwnerTargets,
  SERVING_LOCK_CLASS,
} from "../spike/owner-slots";
import { poolConfig } from "../storage/pool";
import { integrationPg } from "./integration/integration-env";
import { createTestSchema, type TestSchema } from "./integration/test-schema";

describe.skipIf(!integrationPg)("owner slots on Postgres", () => {
  let schema: TestSchema;
  const pools: pg.Pool[] = [];
  const tasks: OwnerSlots[] = [];

  beforeEach(async () => {
    if (!integrationPg) {
      return;
    }
    schema = await createTestSchema(integrationPg);
  });

  afterEach(async () => {
    for (const held of tasks.splice(0)) {
      held.release();
    }
    await schema?.drop();
    pools.length = 0;
  });

  function task(
    slotCount = 2,
    join: OwnerTargets["join"] = () => Promise.resolve()
  ): {
    pool: pg.Pool;
    slots: OwnerSlots;
    leave: ReturnType<typeof vi.fn>;
  } {
    const pool = schema.connect();
    pools.push(pool);
    const leave = vi.fn(() => Promise.resolve());
    const slots = createOwnerSlots({
      pool,
      slotCount,
      targets: { join, leave },
    });
    tasks.push(slots);
    return { pool, slots, leave };
  }

  it("holds one slot per task, lists them, and marks a draining one", async () => {
    const first = task();
    const second = task();

    expect(await first.slots.claim()).toBe(0);
    expect(await second.slots.claim()).toBe(1);
    expect(await task().slots.claim()).toBeUndefined();

    await first.slots.drain();

    expect((await second.slots.owners()).owners).toEqual([
      { slot: 0, draining: true },
      { slot: 1, draining: false },
    ]);
    await first.slots.leave();
    expect(first.leave).toHaveBeenCalledWith(0);
  });

  it("lists a slot as draining until its target group join finishes", async () => {
    let finishJoin = () => undefined;
    let joinEntered = () => undefined;
    const entered = new Promise<void>((resolve) => {
      joinEntered = resolve;
    });
    const joining = task(1, () => {
      return new Promise<void>((resolve) => {
        finishJoin = resolve;
        joinEntered();
      });
    });
    const reader = task(1);

    const claimed = joining.slots.claim();
    await vi.waitFor(async () =>
      expect((await reader.slots.owners()).owners).toEqual([
        { slot: 0, draining: true },
      ])
    );
    await entered;
    finishJoin();

    expect(await claimed).toBe(0);
    expect((await reader.slots.owners()).owners).toEqual([
      { slot: 0, draining: false },
    ]);
  });

  it("lists only this database's slots, as advisory locks are per database (PR #9609 review)", async () => {
    if (!integrationPg) {
      return;
    }
    const otherDatabase = new pg.Client({
      ...poolConfig(integrationPg),
      database:
        integrationPg.database === OTHER_DATABASE
          ? OTHER_DATABASE_FALLBACK
          : OTHER_DATABASE,
    });
    await otherDatabase.connect();
    try {
      for (const lockClass of [OWNER_LOCK_CLASS, SERVING_LOCK_CLASS]) {
        await otherDatabase.query("SELECT pg_advisory_lock($1::int, 0::int)", [
          lockClass,
        ]);
      }
      const here = task(1);

      expect((await here.slots.owners()).owners).toEqual([]);
      expect(await here.slots.claim()).toBe(0);
      expect((await here.slots.owners()).owners).toEqual([
        { slot: 0, draining: false },
      ]);
    } finally {
      await otherDatabase.end();
    }
  });

  it("frees a slot when its task's connection ends, with no expiry to wait for", async () => {
    const crashing = task(1);
    await crashing.slots.claim();
    const waiting = task(1);
    expect(await waiting.slots.claim()).toBeUndefined();

    const holders = `SELECT pid FROM pg_locks
       WHERE locktype = 'advisory' AND classid = $1::oid AND objid = 0
         AND database = (SELECT oid FROM pg_database WHERE datname = current_database())`;
    const admin = schema.connect();
    const { rows: terminated } = await admin.query<{ ended: boolean }>(
      `SELECT pg_terminate_backend(pid) AS ended FROM (${holders}) AS held`,
      [OWNER_LOCK_CLASS]
    );
    expect(terminated).toEqual([{ ended: true }]);
    await vi.waitFor(
      async () =>
        expect((await admin.query(holders, [OWNER_LOCK_CLASS])).rows).toEqual(
          []
        ),
      { timeout: 5000 }
    );

    expect(await waiting.slots.claim()).toBe(0);
    expect((await waiting.slots.owners()).owners).toEqual([
      { slot: 0, draining: false },
    ]);
  });
});

const OTHER_DATABASE = "postgres";
const OTHER_DATABASE_FALLBACK = "template1";
