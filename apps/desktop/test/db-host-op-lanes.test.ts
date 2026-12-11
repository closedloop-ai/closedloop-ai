import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { DEFAULT_READER_POOL_SIZE } from "../src/main/database/connection-pragmas.js";
import {
  BOUNDED_READ_OPS,
  DB_HOST_EXCLUSIVE_OP,
} from "../src/main/database/db-host/db-host-op-lane-registry.js";
import {
  BOUNDED_READ_OP_LIMIT,
  createDbHostOpLanes,
  HEAVY_STORE_OPS,
  SESSIONS_PAGE_MAX_CONCURRENT_BOUNDED_OPS,
} from "../src/main/database/db-host/db-host-op-lanes.js";
import {
  type BoundedLaneTiming,
  createBoundedOpLane,
} from "../src/main/database/db-host/heavy-op-gate.js";
import { SKILL_SHADOW_INVENTORY_REPAIR_OP } from "../src/main/database/skill-shadow-inventory-repair-boundary.js";
import { SessionFacetDimension } from "../src/main/session/shared-agent-sessions-facet-usage.js";

const BOOM = /boom/;
const FANOUT = 15;

const HEAVY_BACKFILL_OP = "artifactLinks.backfill";

const TURN_BUDGET = 20;

async function turnBudget(turns: number): Promise<"blocked"> {
  for (let i = 0; i < turns; i++) {
    await new Promise((resolve) => setImmediate(resolve));
  }
  return "blocked";
}

const PER_TASK_RETAINED_BYTES = 1024 * 1024;

function makeTracker(): {
  task: () => Promise<void>;
  maxActive: number;
  active: number;
  peakRetainedBytes: number;
} {
  const tracker = {
    active: 0,
    maxActive: 0,
    peakRetainedBytes: 0,
    task: async (): Promise<void> => {
      tracker.active += 1;
      tracker.maxActive = Math.max(tracker.maxActive, tracker.active);
      const held = new Uint8Array(PER_TASK_RETAINED_BYTES);
      held[0] = 1;
      tracker.peakRetainedBytes = Math.max(
        tracker.peakRetainedBytes,
        tracker.active * held.byteLength
      );
      for (let i = 0; i < 3; i++) {
        await new Promise((resolve) => setImmediate(resolve));
      }
      tracker.active -= 1;
    },
  };
  return tracker;
}

describe("createBoundedOpLane", () => {
  it("never exceeds its limit, and bounds peak working set to limit × per-task", async () => {
    const lane = createBoundedOpLane({ limit: 2 });
    const tracker = makeTracker();

    await Promise.all(
      Array.from({ length: FANOUT }, () => lane.runBounded(tracker.task))
    );

    assert.equal(tracker.maxActive, 2);
    assert.equal(tracker.peakRetainedBytes, 2 * PER_TASK_RETAINED_BYTES);
    assert.ok(
      tracker.peakRetainedBytes < FANOUT * PER_TASK_RETAINED_BYTES,
      "an unbounded lane would retain the full fan-out at once"
    );
    assert.equal(tracker.active, 0);
  });

  it("coerces a degenerate limit to 1 rather than deadlocking", async () => {
    for (const limit of [0, -3, Number.NaN, Number.POSITIVE_INFINITY]) {
      const lane = createBoundedOpLane({ limit });
      const tracker = makeTracker();

      await Promise.all(
        Array.from({ length: 4 }, () => lane.runBounded(tracker.task))
      );

      assert.equal(
        tracker.maxActive,
        1,
        `limit ${String(limit)} must still admit work`
      );
    }
  });

  it("releases the permit when a task rejects, so the lane cannot wedge", async () => {
    const lane = createBoundedOpLane({ limit: 1 });

    await assert.rejects(
      () => lane.runBounded(() => Promise.reject(new Error("boom"))),
      BOOM
    );
    assert.equal(await lane.runBounded(() => Promise.resolve("ok")), "ok");
  });

  it("runs waiters in FIFO order so a steady arrival stream cannot starve one", async () => {
    const lane = createBoundedOpLane({ limit: 1 });
    const order: number[] = [];

    await Promise.all(
      Array.from({ length: 5 }, (_unused, i) =>
        lane.runBounded(async () => {
          await new Promise((resolve) => setImmediate(resolve));
          order.push(i);
        })
      )
    );

    assert.deepEqual(order, [0, 1, 2, 3, 4]);
  });

  it("keeps FIFO order across STAGGERED arrivals, not just a same-turn burst", async () => {
    const lane = createBoundedOpLane({ limit: 1 });
    const order: string[] = [];
    let releaseHolder = (): void => {};
    const holderDone = new Promise<void>((resolve) => {
      releaseHolder = resolve;
    });

    const holder = lane.runBounded(async () => {
      order.push("holder");
      await holderDone;
    });
    await new Promise((resolve) => setImmediate(resolve));
    const queued = lane.runBounded(() => {
      order.push("queued");
      return Promise.resolve();
    });
    await new Promise((resolve) => setImmediate(resolve));
    const late = lane.runBounded(() => {
      order.push("late");
      return Promise.resolve();
    });

    releaseHolder();
    await Promise.all([holder, queued, late]);

    assert.deepEqual(order, ["holder", "queued", "late"]);
  });

  it("awaits the admission gate before the task runs", async () => {
    const events: string[] = [];
    const lane = createBoundedOpLane({
      limit: 1,
      admit: async () => {
        events.push("admit");
        await new Promise((resolve) => setImmediate(resolve));
      },
    });

    await lane.runBounded(() => {
      events.push("task");
      return Promise.resolve();
    });

    assert.deepEqual(events, ["admit", "task"]);
  });

  it("holds NO permit while parked in admission, so parking cannot block the lane", async () => {
    let releaseFirstAdmit = (): void => {};
    const firstParked = new Promise<void>((resolve) => {
      releaseFirstAdmit = resolve;
    });
    let admitCalls = 0;
    const lane = createBoundedOpLane({
      limit: 1,
      admit: () => {
        admitCalls += 1;
        return admitCalls === 1 ? firstParked : Promise.resolve();
      },
    });

    const ran: string[] = [];
    const parked = lane.runBounded(async () => {
      ran.push("parked");
      await Promise.resolve();
    });
    const clear = lane.runBounded(async () => {
      ran.push("clear");
      await Promise.resolve();
    });

    await clear;
    assert.deepEqual(ran, ["clear"]);

    releaseFirstAdmit();
    await parked;
    assert.deepEqual(ran, ["clear", "parked"]);
  });

  it("re-consults pressure for a QUEUED op, but not for a fast-path one", async () => {
    let admitCalls = 0;
    const lane = createBoundedOpLane({
      limit: 1,
      admit: () => {
        admitCalls += 1;
        return Promise.resolve();
      },
    });

    await lane.runBounded(() => Promise.resolve());
    assert.equal(
      admitCalls,
      1,
      "a fast-path op consults admission exactly once"
    );

    admitCalls = 0;
    await Promise.all([
      lane.runBounded(async () => {
        await new Promise((resolve) => setImmediate(resolve));
      }),
      lane.runBounded(() => Promise.resolve()),
    ]);
    assert.equal(
      admitCalls,
      3,
      "the queued op re-consults pressure after acquiring its permit"
    );
  });

  it("HOLDS its permit while parked in the post-acquire check, unlike the pre-acquire one", async () => {
    let releaseSecondAdmit = (): void => {};
    const secondAdmitParked = new Promise<void>((resolve) => {
      releaseSecondAdmit = resolve;
    });
    let admitCalls = 0;
    const lane = createBoundedOpLane({
      limit: 1,
      admit: () => {
        admitCalls += 1;
        return admitCalls === 3 ? secondAdmitParked : Promise.resolve();
      },
    });

    const ran: string[] = [];
    let releaseHolder = (): void => {};
    const holderDone = new Promise<void>((resolve) => {
      releaseHolder = resolve;
    });
    const holder = lane.runBounded(async () => {
      ran.push("holder");
      await holderDone;
    });
    await new Promise((resolve) => setImmediate(resolve));
    const queued = lane.runBounded(() => {
      ran.push("queued");
      return Promise.resolve();
    });
    releaseHolder();
    await holder;

    const late = lane
      .runBounded(() => {
        ran.push("late");
        return Promise.resolve();
      })
      .then(() => "late" as const);
    const outcome = await Promise.race([late, turnBudget(TURN_BUDGET)]);

    assert.equal(
      outcome,
      "blocked",
      "a post-acquire park must hold its permit — moving that wait outside the permit would let `late` through"
    );
    assert.deepEqual(ran, ["holder"]);

    releaseSecondAdmit();
    await Promise.all([queued, late]);
    assert.deepEqual(ran, ["holder", "queued", "late"]);
  });

  it("releases the permit when the post-acquire admission gate rejects", async () => {
    let admitCalls = 0;
    const lane = createBoundedOpLane({
      limit: 1,
      admit: () => {
        admitCalls += 1;
        return admitCalls === 3
          ? Promise.reject(new Error("boom"))
          : Promise.resolve();
      },
    });

    const holder = lane.runBounded(async () => {
      await new Promise((resolve) => setImmediate(resolve));
    });
    const rejected = lane.runBounded(() => Promise.resolve("never"));

    await holder;
    await assert.rejects(() => rejected, BOOM);
    assert.equal(await lane.runBounded(() => Promise.resolve("ok")), "ok");
  });

  it("admits every op even when the admission gate gives up under sustained pressure", async () => {
    let parks = 0;
    const lane = createBoundedOpLane({
      limit: 2,
      admit: async () => {
        parks += 1;
        await new Promise((resolve) => setImmediate(resolve));
      },
    });
    const results = await Promise.all(
      Array.from({ length: FANOUT }, (_unused, i) =>
        lane.runBounded(() => Promise.resolve(i))
      )
    );
    assert.equal(parks, FANOUT, "every op consults the admission gate");
    assert.deepEqual(
      results,
      Array.from({ length: FANOUT }, (_u, i) => i),
      "nothing is dropped or reordered by a gate that defers"
    );
  });
});

describe("createDbHostOpLanes — the production routing decision", () => {
  it("bounds every gated op through ONE SHARED ceiling, not one ceiling each", async () => {
    const lanes = createDbHostOpLanes();
    const tracker = makeTracker();
    const ops = [...BOUNDED_READ_OPS];

    await Promise.all(
      Array.from({ length: FANOUT * ops.length }, (_unused, i) =>
        lanes.runInvokeOp(ops[i % ops.length] as string, tracker.task)
      )
    );

    assert.equal(
      tracker.maxActive,
      BOUNDED_READ_OP_LIMIT,
      `${ops.join(" + ")} must share one ceiling`
    );
    assert.equal(
      tracker.peakRetainedBytes,
      BOUNDED_READ_OP_LIMIT * PER_TASK_RETAINED_BYTES
    );
    assert.ok(
      BOUNDED_READ_OP_LIMIT < FANOUT,
      "the ceiling must actually bound the fan-out"
    );
    assert.equal(tracker.active, 0);
  });

  it("routes the heavy syncSource, dashboard, diagnostics AND named Branch reads, and nothing else", () => {
    assert.deepEqual([...BOUNDED_READ_OPS].sort(), [
      "dashboard.getAnalytics",
      "dashboard.getCoreFeatures",
      "dashboard.getPlans",
      "dashboard.getPullRequests",
      "dashboard.getSkills",
      "dashboard.getSubAgents",
      "dashboard.getTokenAnalytics",
      "dashboard.getTools",
      "dashboard.getWorkflowData",
      "diagnostics.getData",
      "readBranchCanonicalActivityRows",
      "readBranchMetricEventEvidence",
      "syncSource.aggregateAnalytics",
      "syncSource.aggregateUsage",
      "syncSource.countSessionListGroups",
      "syncSource.loadClaudeCodeTelemetryPendingSessions",
      "syncSource.loadSessionLocCosts",
      "syncSource.loadSyncedSessions",
      "syncSource.loadUsageSessions",
      "syncSource.projectSessionList",
      "syncSource.resolveComponentSessionIds",
    ]);
  });

  it("shares ONE ceiling between a dashboard read and a Sessions read", async () => {
    const lanes = createDbHostOpLanes();
    const tracker = makeTracker();
    const ops = ["dashboard.getPlans", "syncSource.aggregateUsage"];

    await Promise.all(
      Array.from({ length: FANOUT * ops.length }, (_unused, i) =>
        lanes.runInvokeOp(ops[i % ops.length] as string, tracker.task)
      )
    );

    assert.equal(tracker.maxActive, BOUNDED_READ_OP_LIMIT);
    assert.equal(
      tracker.peakRetainedBytes,
      BOUNDED_READ_OP_LIMIT * PER_TASK_RETAINED_BYTES
    );
    assert.equal(tracker.active, 0);
  });

  it("keeps the insights op OUT of the bounded lane — it has its own", () => {
    assert.ok(!BOUNDED_READ_OPS.has(DB_HOST_EXCLUSIVE_OP));
  });

  it("leaves cheap invoke ops UNGATED so the UI never queues behind a heavy read", async () => {
    const lanes = createDbHostOpLanes();
    const tracker = makeTracker();

    await Promise.all(
      Array.from({ length: FANOUT }, () =>
        lanes.runInvokeOp("syncSource.countSessions", tracker.task)
      )
    );

    assert.equal(tracker.maxActive, FANOUT);
  });

  it("serializes heavy store ops and leaves light ones immediate", async () => {
    const lanes = createDbHostOpLanes();
    const heavy = makeTracker();
    const light = makeTracker();

    await Promise.all([
      ...Array.from({ length: 4 }, () =>
        lanes.runStoreOp(HEAVY_BACKFILL_OP, heavy.task)
      ),
      ...Array.from({ length: 4 }, () =>
        lanes.runStoreOp(SKILL_SHADOW_INVENTORY_REPAIR_OP, light.task)
      ),
    ]);

    assert.equal(heavy.maxActive, 1);
    assert.equal(light.maxActive, 4);
    assert.ok(HEAVY_STORE_OPS.has(HEAVY_BACKFILL_OP));
    assert.ok(!HEAVY_STORE_OPS.has(SKILL_SHADOW_INVENTORY_REPAIR_OP));
  });

  it("runs a bounded read CONCURRENTLY with an exclusive backfill", async () => {
    const lanes = createDbHostOpLanes();
    const order: string[] = [];
    let releaseBackfill = (): void => {};
    const backfillHeld = new Promise<void>((resolve) => {
      releaseBackfill = resolve;
    });

    const backfill = lanes.runStoreOp(HEAVY_BACKFILL_OP, async () => {
      order.push("backfill:start");
      await backfillHeld;
      order.push("backfill:end");
    });
    await new Promise((resolve) => setImmediate(resolve));

    const read = lanes
      .runInvokeOp("syncSource.aggregateUsage", () => {
        order.push("read");
        return Promise.resolve();
      })
      .then(() => "read" as const);
    const outcome = await Promise.race([read, turnBudget(TURN_BUDGET)]);

    assert.equal(
      outcome,
      "read",
      "a bounded read must not serialize behind an exclusive backfill"
    );
    assert.deepEqual(order, ["backfill:start", "read"]);
    releaseBackfill();
    await backfill;
    assert.deepEqual(order, ["backfill:start", "read", "backfill:end"]);
  });

  it("holds the ceiling at 2 — below one page request's width, on purpose", () => {
    assert.equal(BOUNDED_READ_OP_LIMIT, 2);
    assert.ok(
      BOUNDED_READ_OP_LIMIT < SESSIONS_PAGE_MAX_CONCURRENT_BOUNDED_OPS,
      "the ceiling is deliberately below one page request's width — see BOUNDED_READ_OP_LIMIT"
    );
    assert.equal(
      SESSIONS_PAGE_MAX_CONCURRENT_BOUNDED_OPS,
      Object.keys(SessionFacetDimension).length
    );
    assert.equal(BOUNDED_READ_OP_LIMIT, DEFAULT_READER_POOL_SIZE);
    assert.ok(
      BOUNDED_READ_OP_LIMIT < FANOUT,
      "a ceiling at or above the fan-out bounds nothing"
    );
  });

  it("returns each op's own result unchanged — the bound defers, never truncates", async () => {
    const lanes = createDbHostOpLanes();
    const rows = Array.from({ length: FANOUT }, (_unused, i) => [i, i + 1]);

    const results = await Promise.all(
      rows.map((row) =>
        lanes.runInvokeOp("syncSource.aggregateUsage", () =>
          Promise.resolve(row)
        )
      )
    );

    assert.deepEqual(results, rows);
  });

  it("propagates a gated op's rejection to its own caller", async () => {
    const lanes = createDbHostOpLanes();
    await assert.rejects(
      () =>
        lanes.runInvokeOp("syncSource.loadSyncedSessions", () =>
          Promise.reject(new Error("boom"))
        ),
      BOOM
    );
    assert.equal(
      await lanes.runInvokeOp("syncSource.loadSyncedSessions", () =>
        Promise.resolve("ok")
      ),
      "ok"
    );
  });
});

describe("bounded lane admission breakdown", () => {
  function fakeClock(): { now: () => number; tick: (ms: number) => void } {
    let value = 0;
    return {
      now: () => value,
      tick: (ms: number) => {
        value += ms;
      },
    };
  }

  it("bills a queued op's wait to queueMs, NOT to execMs", async () => {
    const clock = fakeClock();
    const seen: BoundedLaneTiming[] = [];
    const lane = createBoundedOpLane({ limit: 1, now: clock.now });

    let releaseFirst: () => void = () => undefined;
    const first = lane.runBounded(
      () =>
        new Promise<void>((resolve) => {
          releaseFirst = resolve;
        }),
      (t) => seen.push(t)
    );
    await Promise.resolve();

    const second = lane.runBounded(
      () => {
        clock.tick(5);
        return Promise.resolve();
      },
      (t) => seen.push(t)
    );
    await Promise.resolve();
    clock.tick(9000);

    releaseFirst();
    await Promise.all([first, second]);

    const queuedTrip = seen.find((t) => t.queued);
    assert.ok(queuedTrip, "the second op should have queued");
    assert.equal(queuedTrip.queueMs, 9000);
    assert.equal(queuedTrip.execMs, 5);
    assert.equal(queuedTrip.activeOnArrival, 1);
  });

  it("records a fast-path acquire as unqueued with no wait", async () => {
    const clock = fakeClock();
    const seen: BoundedLaneTiming[] = [];
    const lane = createBoundedOpLane({ limit: 2, now: clock.now });

    await lane.runBounded(
      () => {
        clock.tick(120);
        return Promise.resolve();
      },
      (t) => seen.push(t)
    );

    assert.equal(seen.length, 1);
    assert.equal(seen[0]?.queued, false);
    assert.equal(seen[0]?.queueMs, 0);
    assert.equal(seen[0]?.reAdmitMs, 0);
    assert.equal(seen[0]?.execMs, 120);
    assert.equal(seen[0]?.activeOnArrival, 0);
  });

  it("attributes a pre-admission memory-pressure park to admitMs, not execMs", async () => {
    const clock = fakeClock();
    const seen: BoundedLaneTiming[] = [];
    const lane = createBoundedOpLane({
      limit: 2,
      now: clock.now,
      admit: () => {
        clock.tick(5000);
        return Promise.resolve();
      },
    });

    await lane.runBounded(
      () => {
        clock.tick(30);
        return Promise.resolve();
      },
      (t) => seen.push(t)
    );

    assert.equal(seen[0]?.admitMs, 5000);
    assert.equal(seen[0]?.queueMs, 0);
    assert.equal(seen[0]?.execMs, 30);
  });

  it("tags each timing with the op name and reports nothing for UNGATED ops", async () => {
    const seen: string[] = [];
    const lanes = createDbHostOpLanes({
      onBoundedTiming: (op) => seen.push(op),
    });

    await lanes.runInvokeOp("syncSource.aggregateUsage", () =>
      Promise.resolve(1)
    );
    await lanes.runInvokeOp("syncSource.countSessions", () =>
      Promise.resolve(2)
    );

    assert.deepEqual(seen, ["syncSource.aggregateUsage"]);
  });

  it("is fail-open: a throwing observer cannot change the op's result", async () => {
    const lane = createBoundedOpLane({ limit: 1 });
    const value = await lane.runBounded(
      () => Promise.resolve("payload"),
      () => {
        throw new Error("observer boom");
      }
    );
    assert.equal(value, "payload");
  });

  function clockThatThrowsAfterTask(): () => number {
    let reads = 0;
    return () => {
      reads += 1;
      if (reads > 3) {
        throw new Error("clock boom");
      }
      return reads;
    };
  }

  it("is fail-open when the clock throws BEFORE the task: the op still runs", async () => {
    const seen: BoundedLaneTiming[] = [];
    let ran = false;
    const lane = createBoundedOpLane({
      limit: 1,
      now: () => {
        throw new Error("clock boom");
      },
    });

    const value = await lane.runBounded(
      () => {
        ran = true;
        return Promise.resolve("payload");
      },
      (t) => seen.push(t)
    );

    assert.equal(ran, true);
    assert.equal(value, "payload");
    assert.deepEqual(seen, []);
  });

  it("is fail-open when the clock throws in the FINALLY: the op's result survives", async () => {
    const seen: BoundedLaneTiming[] = [];
    const lane = createBoundedOpLane({
      limit: 1,
      now: clockThatThrowsAfterTask(),
    });

    const value = await lane.runBounded(
      () => Promise.resolve("payload"),
      (t) => seen.push(t)
    );

    assert.equal(value, "payload");
    assert.deepEqual(seen, []);
  });

  it("is fail-open when the clock throws in the FINALLY: the op's own error survives", async () => {
    const lane = createBoundedOpLane({
      limit: 1,
      now: clockThatThrowsAfterTask(),
    });

    await assert.rejects(
      () =>
        lane.runBounded(
          () => Promise.reject(new Error("boom")),
          () => undefined
        ),
      (error: unknown) => {
        assert.equal((error as Error).message, "boom");
        return true;
      }
    );
  });

  it("drops a lane row rather than reporting a non-finite duration", async () => {
    const seen: BoundedLaneTiming[] = [];
    const lane = createBoundedOpLane({ limit: 1, now: () => Number.NaN });

    const value = await lane.runBounded(
      () => Promise.resolve("payload"),
      (t) => seen.push(t)
    );

    assert.equal(value, "payload");
    assert.deepEqual(seen, []);
  });

  it("still reports a timing when the op REJECTS, so a failure is not invisible", async () => {
    const seen: BoundedLaneTiming[] = [];
    const lane = createBoundedOpLane({ limit: 1 });
    await assert.rejects(
      () =>
        lane.runBounded(
          () => Promise.reject(new Error("boom")),
          (t) => seen.push(t)
        ),
      BOOM
    );
    assert.equal(seen.length, 1);
  });
});
