import assert from "node:assert/strict";
import { describe, it } from "vitest";
import {
  BOUNDED_READ_OPS,
  DB_HOST_EXCLUSIVE_OP,
  DB_HOST_OP_LANE_REGISTRY,
  DbHostAdmissionLane,
  EXCLUSIVE_OPS,
} from "../src/main/database/db-host/db-host-op-lane-registry.js";
import {
  BOUNDED_READ_OP_LIMIT,
  BRANCHES_PAGE_MAX_CONCURRENT_BOUNDED_OPS,
  createDbHostOpLanes,
} from "../src/main/database/db-host/db-host-op-lanes.js";

/**
 * ISS-5957 — the RUNTIME half of the db-host admission-lane REGISTRY.
 *
 * Split from `db-host-op-lanes.test.ts`, which owns the lane MECHANISM (FIFO,
 * permit release, admission parking, timing attribution). This file owns the
 * DECLARATION: which op takes which lane, that the bounded set is derived from
 * those declarations rather than restated beside them, and that the ops ISS-5957
 * newly admits actually share the one ceiling.
 *
 * The COMPILE-TIME half — the guard that makes a lane declaration mandatory, and
 * the `@ts-expect-error` counterfactuals proving it rejects an undeclared heavy
 * op — is `type-tests/db-host-op-lane-coverage.ts`, compiled by
 * `typecheck:type-tests`. A runtime test cannot observe `tsc`, so neither file
 * is the whole guard.
 *
 * As in the sibling file, every concurrency assertion here EXECUTES the
 * production routing decision and asserts no wall-clock timing (gated by
 * `no-timing-assertions`).
 */

const FANOUT = 15;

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

describe("db-host op lane registry", () => {
  it("shares ONE ceiling across the ISS-5957 additions and the Sessions reads", async () => {
    const lanes = createDbHostOpLanes();
    const tracker = makeTracker();
    const ops = [
      "syncSource.aggregateAnalytics",
      "readBranchCanonicalActivityRows",
      "readBranchMetricEventEvidence",
      "syncSource.aggregateUsage",
    ];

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
      tracker.peakRetainedBytes < FANOUT * ops.length * PER_TASK_RETAINED_BYTES,
      "ungated, all four fan-outs would retain their result sets at once"
    );
    assert.equal(tracker.active, 0);
  });

  it("admits a Branches-shaped request at its derived width without queueing it", async () => {
    const lanes = createDbHostOpLanes();
    const tracker = makeTracker();
    const branchOps = [
      "readBranchCanonicalActivityRows",
      "readBranchMetricEventEvidence",
    ];

    await Promise.all(
      Array.from(
        { length: BRANCHES_PAGE_MAX_CONCURRENT_BOUNDED_OPS },
        (_u, i) =>
          lanes.runInvokeOp(
            branchOps[i % branchOps.length] as string,
            tracker.task
          )
      )
    );

    assert.equal(
      tracker.maxActive,
      BRANCHES_PAGE_MAX_CONCURRENT_BOUNDED_OPS,
      "a lone Branches request must run at its full derived width, unqueued"
    );
    assert.ok(
      BRANCHES_PAGE_MAX_CONCURRENT_BOUNDED_OPS <= BOUNDED_READ_OP_LIMIT,
      "the ceiling must leave room for one whole Branches request"
    );
    assert.equal(tracker.active, 0);
  });

  it("declares a lane for every named op, and derives the set from those declarations", () => {
    const derived = DB_HOST_OP_LANE_REGISTRY.flatMap(([prefix, lanes]) =>
      Object.entries(lanes)
        .filter(([, lane]) => lane === DbHostAdmissionLane.BoundedRead)
        .map(([name]) => (prefix === "" ? name : `${prefix}.${name}`))
    );

    assert.deepEqual([...BOUNDED_READ_OPS].sort(), derived.sort());
    assert.ok(derived.length > 0);
    const lanesDeclared = DB_HOST_OP_LANE_REGISTRY.flatMap(([, lanes]) =>
      Object.values(lanes)
    );
    assert.ok(
      lanesDeclared.every((lane) =>
        Object.values(DbHostAdmissionLane).includes(lane)
      )
    );
  });

  it("declares the insights op EXCLUSIVE rather than leaving it unclassified", () => {
    const dashboard = DB_HOST_OP_LANE_REGISTRY.find(
      ([prefix]) => prefix === "dashboard"
    )?.[1];
    const insightsName = DB_HOST_EXCLUSIVE_OP.split(".")[1] as string;

    assert.equal(dashboard?.[insightsName], DbHostAdmissionLane.Exclusive);
    assert.ok(!BOUNDED_READ_OPS.has(DB_HOST_EXCLUSIVE_OP));
  });

  it("derives the EXCLUSIVE set from the declarations, same as the bounded one", () => {
    const derived = DB_HOST_OP_LANE_REGISTRY.flatMap(([prefix, lanes]) =>
      Object.entries(lanes)
        .filter(([, lane]) => lane === DbHostAdmissionLane.Exclusive)
        .map(([name]) => (prefix === "" ? name : `${prefix}.${name}`))
    );

    assert.deepEqual([...EXCLUSIVE_OPS].sort(), derived.sort());
    assert.deepEqual([...EXCLUSIVE_OPS], [DB_HOST_EXCLUSIVE_OP]);
    assert.ok([...EXCLUSIVE_OPS].every((op) => !BOUNDED_READ_OPS.has(op)));
  });
});
