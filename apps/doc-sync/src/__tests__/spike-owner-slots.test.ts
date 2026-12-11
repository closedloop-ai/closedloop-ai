import { describe, expect, it, vi } from "vitest";
import {
  createOwnerSlots,
  OWNER_LOCK_CLASS,
  type OwnerTargets,
  SERVING_LOCK_CLASS,
} from "../spike/owner-slots";

function fakeDatabase() {
  const held = new Map<string, FakeSession>();
  const sessions: FakeSession[] = [];
  class FakeSession {
    ended = false;
    on = vi.fn();
    release = vi.fn(() => this.end());
    end() {
      this.ended = true;
      for (const [key, owner] of held) {
        if (owner === this) {
          held.delete(key);
        }
      }
    }
    query(sql: string, params: number[]) {
      if (sql.includes("pg_advisory_unlock")) {
        const key = `${params[0]}:${params[1]}`;
        const unlocked = held.get(key) === this;
        if (unlocked) {
          held.delete(key);
        }
        return Promise.resolve({ rows: [{ pg_advisory_unlock: unlocked }] });
      }
      if (sql.includes("pg_try_advisory_lock")) {
        const key = `${params[0]}:${params[1]}`;
        const owner = held.get(key);
        if (owner !== undefined && owner !== this) {
          return Promise.resolve({ rows: [{ locked: false }] });
        }
        held.set(key, this);
        return Promise.resolve({ rows: [{ locked: true }] });
      }
      return Promise.resolve({
        rows: [...held.keys()].map((key) => {
          const [classid, objid] = key.split(":");
          return { classid, objid };
        }),
      });
    }
  }
  const pool = {
    connect: () => {
      const session = new FakeSession();
      sessions.push(session);
      return Promise.resolve(session);
    },
    query: (sql: string, params: number[]) =>
      new FakeSession().query(sql, params),
  };
  return { pool, sessions };
}

function task(
  database: ReturnType<typeof fakeDatabase>,
  slotCount = 2,
  join: OwnerTargets["join"] = () => Promise.resolve()
) {
  const targets: OwnerTargets = {
    join: vi.fn(join),
    leave: vi.fn(() => Promise.resolve()),
  };
  const slots = createOwnerSlots({
    pool: database.pool as never,
    slotCount,
    targets,
  });
  return { slots, targets };
}

describe("owner slots", () => {
  it("gives each task its own slot and joins that slot's target group", async () => {
    const database = fakeDatabase();
    const first = task(database);
    const second = task(database);

    expect(await first.slots.claim()).toBe(0);
    expect(await second.slots.claim()).toBe(1);

    expect(first.targets.join).toHaveBeenCalledWith(0);
    expect(second.targets.join).toHaveBeenCalledWith(1);
    expect((await first.slots.owners()).owners).toEqual([
      { slot: 0, draining: false },
      { slot: 1, draining: false },
    ]);
  });

  it("leaves a task with no slot, and joins nothing, once every slot is held", async () => {
    const database = fakeDatabase();
    await task(database, 1).slots.claim();
    const late = task(database, 1);

    expect(await late.slots.claim()).toBeUndefined();

    expect(late.targets.join).not.toHaveBeenCalled();
  });

  it("frees a crashed task's slot at once, with no expiry to wait for", async () => {
    const database = fakeDatabase();
    const crashing = task(database, 1);
    await crashing.slots.claim();
    const replacement = task(database, 1);
    expect(await replacement.slots.claim()).toBeUndefined();

    database.sessions[0]?.end();

    expect(await replacement.slots.claim()).toBe(0);
  });

  it("keeps a slot out of routing until its target group join finishes (PR #9609 review)", async () => {
    const database = fakeDatabase();
    let finishJoin = () => undefined;
    const joining = task(database, 2, () => {
      return new Promise<void>((resolve) => {
        finishJoin = resolve;
      });
    });
    const reader = task(database);

    const claimed = joining.slots.claim();
    await vi.waitFor(() => expect(joining.targets.join).toHaveBeenCalled());

    expect((await reader.slots.owners()).owners).toEqual([
      { slot: 0, draining: true },
    ]);
    finishJoin();
    expect(await claimed).toBe(0);
    expect((await reader.slots.owners()).owners).toEqual([
      { slot: 0, draining: false },
    ]);
  });

  it("frees the slot when its target group join fails", async () => {
    const database = fakeDatabase();
    const failing = task(database, 1, () =>
      Promise.reject(new Error("RegisterTargets refused"))
    );

    await expect(failing.slots.claim()).rejects.toThrow(
      "RegisterTargets refused"
    );

    expect(await task(database, 1).slots.claim()).toBe(0);
  });

  it("marks a draining slot and keeps it held; leaving its target group is separate", async () => {
    const database = fakeDatabase();
    const draining = task(database);
    const staying = task(database);
    await draining.slots.claim();
    await staying.slots.claim();

    await draining.slots.drain();

    expect(draining.targets.leave).not.toHaveBeenCalled();
    expect((await staying.slots.owners()).owners).toEqual([
      { slot: 0, draining: true },
      { slot: 1, draining: false },
    ]);
    const newcomer = task(database);
    expect(await newcomer.slots.claim()).toBeUndefined();

    await draining.slots.leave();

    expect(draining.targets.leave).toHaveBeenCalledWith(0);
    expect(staying.targets.leave).not.toHaveBeenCalled();
  });

  it("does nothing on drain or leave for a task that holds no slot", async () => {
    const database = fakeDatabase();
    const idle = task(database);

    await idle.slots.drain();
    await idle.slots.leave();

    expect(idle.targets.leave).not.toHaveBeenCalled();
  });

  it("keeps the two lock classes apart, so a serving mark is never read as a held slot", () => {
    expect(OWNER_LOCK_CLASS).not.toBe(SERVING_LOCK_CLASS);
  });
});
