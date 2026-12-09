import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Node } from "typescript6";
import {
  createSourceFile,
  forEachChild,
  isCallExpression,
  isFunctionDeclaration,
  isIdentifier,
  ScriptKind,
  ScriptTarget,
} from "typescript6";
import { describe, it } from "vitest";
import type { Importer } from "../src/main/dashboard/agent-dashboard-db-types.js";
import {
  callDbHostOp,
  type DbHostInvokeDeps,
  dispatchDbHostInvoke,
  UNDISPATCHED_WRITE_PROBE_OP,
} from "../src/main/database/db-host/db-host-invoke-dispatch.js";
import {
  DB_HOST_EXCLUSIVE_OP,
  EXCLUSIVE_OPS,
} from "../src/main/database/db-host/db-host-op-lane-registry.js";
import {
  BOUNDED_READ_OP_LIMIT,
  createDbHostOpLanes,
} from "../src/main/database/db-host/db-host-op-lanes.js";
import { DB_HOST_STORE_OP_PREFIX } from "../src/main/database/db-host/db-host-store-op-registry.js";
import {
  type WriteDispatchProbe,
  WriteDispatchState,
  WriteQueueCancelOutcome,
} from "../src/main/database/write-queue.js";

const FANOUT = 15;
const TURN_BUDGET = 20;
const CANCEL_IN_FLIGHT_WRITE_METHOD =
  "cancelInFlightWrite" satisfies keyof Importer;
const CANCEL_IN_FLIGHT_WRITE_OP =
  `importer.${CANCEL_IN_FLIGHT_WRITE_METHOD}` as const;
const ABSENT_PROBE: WriteDispatchProbe = {
  state: WriteDispatchState.Absent,
  taskSeq: null,
};
const HEAVY_BACKFILL_OP = "artifactLinks.backfill";
const LIGHT_STORE_OP = "catalog.fetch.rows";
const NOT_INITIALIZED = /db-host not initialized/;
const NOT_CALLABLE = /not callable/;

async function turnBudget(turns: number): Promise<"blocked"> {
  for (let i = 0; i < turns; i++) {
    await new Promise((resolve) => setImmediate(resolve));
  }
  return "blocked";
}

type Harness = {
  deps: DbHostInvokeDeps;
  runStoreOp: (op: string, args: unknown[]) => Promise<unknown>;
  events: string[];
  delivered: unknown[];
  active: number;
  maxActive: number;
};

function makeHarness(): Harness {
  const harness: Harness = {
    active: 0,
    maxActive: 0,
    delivered: [],
    events: [],
    runStoreOp: () => Promise.reject(new Error("replaced below")),
    deps: undefined as unknown as DbHostInvokeDeps,
  };
  const track = async (marker: unknown): Promise<unknown> => {
    harness.active += 1;
    harness.maxActive = Math.max(harness.maxActive, harness.active);
    harness.events.push(`task:${String(marker)}`);
    for (let i = 0; i < 3; i++) {
      await new Promise((resolve) => setImmediate(resolve));
    }
    harness.active -= 1;
    return marker;
  };
  const root = {
    syncSource: {
      aggregateUsage: track,
      loadSyncedSessions: track,
      loadUsageSessions: track,
      countSessions: track,
      notAFunction: 7,
    },
    dashboard: { getInsights: track, getPlans: track },
  };
  harness.runStoreOp = (_op: string, args: unknown[]) => track(args[0]);
  harness.deps = {
    lanes: createDbHostOpLanes(),
    isOpen: () => true,
    runOnStore: (op: string, args: unknown[]) =>
      op.startsWith(DB_HOST_STORE_OP_PREFIX)
        ? harness.runStoreOp(op, args)
        : callDbHostOp(root, op, args),
    probeUndispatchedWrite: () => ABSENT_PROBE,
    getInsights: (args, compute) =>
      compute(() => undefined).then(() => args[0]),
    deliver: (value: unknown) => {
      harness.delivered.push(value);
      harness.events.push(`deliver:${String(value)}`);
    },
  };
  return harness;
}

const WORKER_PATH = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "../src/main/database/db-host/db-host-worker.ts"
);

function readCallsInHandleInvoke(): string[] {
  const source = createSourceFile(
    WORKER_PATH,
    readFileSync(WORKER_PATH, "utf8"),
    ScriptTarget.Latest,
    true,
    ScriptKind.TS
  );
  let handleInvoke: Node | undefined;
  forEachChild(source, (node) => {
    if (
      isFunctionDeclaration(node) &&
      node.name?.getText(source) === "handleInvoke"
    ) {
      handleInvoke = node;
    }
  });
  if (!handleInvoke) {
    throw new Error("handleInvoke not found in db-host-worker.ts");
  }
  const calls: string[] = [];
  const visit = (node: Node): void => {
    if (isCallExpression(node) && isIdentifier(node.expression)) {
      calls.push(node.expression.getText(source));
    }
    forEachChild(node, visit);
  };
  forEachChild(handleInvoke, visit);
  return calls;
}

describe("dispatchDbHostInvoke — the real routing branches", () => {
  it("caps the bounded-read branch at the lane ceiling", async () => {
    const harness = makeHarness();

    await Promise.all(
      Array.from({ length: FANOUT }, (_unused, i) =>
        dispatchDbHostInvoke("syncSource.aggregateUsage", [i], harness.deps)
      )
    );

    assert.equal(harness.maxActive, BOUNDED_READ_OP_LIMIT);
    assert.equal(harness.delivered.length, FANOUT);
  });

  it("caps a dashboard whole-corpus read through the SAME branch, not the insights one", async () => {
    const harness = makeHarness();

    await Promise.all(
      Array.from({ length: FANOUT }, (_unused, i) =>
        dispatchDbHostInvoke("dashboard.getPlans", [i], harness.deps)
      )
    );

    assert.equal(harness.maxActive, BOUNDED_READ_OP_LIMIT);
    assert.equal(harness.delivered.length, FANOUT);
    assert.deepEqual(
      harness.delivered,
      Array.from({ length: FANOUT }, (_unused, i) => i),
      "per-caller result preservation: the lane defers calls, it does not fold them together"
    );
  });

  it("leaves an ungated invoke op uncapped, so the gate is a filter and not a blanket", async () => {
    const harness = makeHarness();

    await Promise.all(
      Array.from({ length: FANOUT }, (_unused, i) =>
        dispatchDbHostInvoke("syncSource.countSessions", [i], harness.deps)
      )
    );

    assert.equal(harness.maxActive, FANOUT);
  });

  it("serializes a heavy store op and leaves a light one immediate", async () => {
    const heavy = makeHarness();
    await Promise.all(
      Array.from({ length: 4 }, (_unused, i) =>
        dispatchDbHostInvoke(
          `${DB_HOST_STORE_OP_PREFIX}${HEAVY_BACKFILL_OP}`,
          [i],
          heavy.deps
        )
      )
    );
    assert.equal(heavy.maxActive, 1);

    const light = makeHarness();
    await Promise.all(
      Array.from({ length: 4 }, (_unused, i) =>
        dispatchDbHostInvoke(
          `${DB_HOST_STORE_OP_PREFIX}${LIGHT_STORE_OP}`,
          [i],
          light.deps
        )
      )
    );
    assert.equal(light.maxActive, 4);
  });

  it("shares ONE exclusive gate between the insights recompute and a heavy backfill", async () => {
    const harness = makeHarness();

    await Promise.all([
      dispatchDbHostInvoke(DB_HOST_EXCLUSIVE_OP, ["insights"], harness.deps),
      dispatchDbHostInvoke(
        `${DB_HOST_STORE_OP_PREFIX}${HEAVY_BACKFILL_OP}`,
        ["backfill"],
        harness.deps
      ),
    ]);

    assert.equal(harness.maxActive, 1);
    assert.equal(harness.delivered.length, 2);
  });

  it("routes EVERY registry-declared exclusive op to the exclusive gate", async () => {
    assert.ok(EXCLUSIVE_OPS.size > 0, "a vacuous set would pass every assert");

    for (const op of EXCLUSIVE_OPS) {
      const harness = makeHarness();
      const cacheSeen: string[] = [];
      const deps: DbHostInvokeDeps = {
        ...harness.deps,
        getInsights: (args, compute) => {
          cacheSeen.push(op);
          return harness.deps.getInsights(args, compute);
        },
      };

      await dispatchDbHostInvoke(op, [op], deps);

      assert.deepEqual(cacheSeen, [op], `${op} must reach the exclusive gate`);
      assert.equal(harness.delivered.length, 1);
    }
  });

  it("sends an op the registry does NOT declare exclusive through runInvokeOp", async () => {
    const harness = makeHarness();
    const cacheSeen: string[] = [];
    const deps: DbHostInvokeDeps = {
      ...harness.deps,
      getInsights: (args, compute) => {
        cacheSeen.push("cache");
        return harness.deps.getInsights(args, compute);
      },
    };
    const boundedDashboardOp = "dashboard.getPlans";
    assert.ok(!EXCLUSIVE_OPS.has(boundedDashboardOp));

    await dispatchDbHostInvoke(boundedDashboardOp, ["plans"], deps);

    assert.deepEqual(cacheSeen, []);
    assert.deepEqual(harness.delivered, ["plans"]);
  });

  it("runs a bounded read CONCURRENTLY with an exclusive backfill", async () => {
    const harness = makeHarness();
    let releaseBackfill = (): void => {};
    const backfillHeld = new Promise<void>((resolve) => {
      releaseBackfill = resolve;
    });
    harness.runStoreOp = async () => {
      harness.events.push("task:backfill");
      await backfillHeld;
      return "backfill";
    };

    const backfill = dispatchDbHostInvoke(
      `${DB_HOST_STORE_OP_PREFIX}${HEAVY_BACKFILL_OP}`,
      [],
      harness.deps
    );
    await new Promise((resolve) => setImmediate(resolve));
    const read = dispatchDbHostInvoke(
      "syncSource.aggregateUsage",
      ["read"],
      harness.deps
    ).then(() => "read" as const);

    assert.equal(await Promise.race([read, turnBudget(TURN_BUDGET)]), "read");
    releaseBackfill();
    await backfill;
    assert.deepEqual(harness.delivered, ["read", "backfill"]);
  });

  it("holds the lane permit until the result is DELIVERED, not merely produced", async () => {
    const harness = makeHarness();
    const markers = Array.from(
      { length: BOUNDED_READ_OP_LIMIT + 1 },
      (_unused, i) => `op${i}`
    );

    await Promise.all(
      markers.map((marker) =>
        dispatchDbHostInvoke(
          "syncSource.aggregateUsage",
          [marker],
          harness.deps
        )
      )
    );

    const queuedStart = harness.events.indexOf(
      `task:${markers.at(-1) as string}`
    );
    const firstDelivery = harness.events.findIndex((event) =>
      event.startsWith("deliver:")
    );
    assert.ok(queuedStart >= 0 && firstDelivery >= 0);
    assert.ok(
      queuedStart > firstDelivery,
      `the queued op must start only after a delivery released a permit — got ${harness.events.join(", ")}`
    );
    assert.equal(harness.delivered.length, markers.length);
  });

  it("delivers the insights result OUTSIDE the gate, since the cache fans one value to many callers", async () => {
    const harness = makeHarness();
    const shared = { value: "insights" };
    let computes = 0;
    harness.deps = {
      ...harness.deps,
      getInsights: async (_args, compute) => {
        computes += 1;
        await compute(() => undefined);
        return shared;
      },
    };

    await Promise.all(
      Array.from({ length: 3 }, (_unused, i) =>
        dispatchDbHostInvoke(DB_HOST_EXCLUSIVE_OP, [i], harness.deps)
      )
    );

    assert.equal(computes, 3);
    assert.deepEqual(harness.delivered, [shared, shared, shared]);
  });

  it("delivers nothing and throws when the op is missing or not callable", async () => {
    const harness = makeHarness();

    await assert.rejects(
      () => dispatchDbHostInvoke("syncSource.notAFunction", [], harness.deps),
      NOT_CALLABLE
    );
    await assert.rejects(
      () => dispatchDbHostInvoke("syncSource.nope", [], harness.deps),
      NOT_CALLABLE
    );
    assert.deepEqual(harness.delivered, []);
  });

  it("refuses every branch before the runtime is open", async () => {
    const harness = makeHarness();
    const closed: DbHostInvokeDeps = { ...harness.deps, isOpen: () => false };

    for (const op of [
      "syncSource.aggregateUsage",
      `${DB_HOST_STORE_OP_PREFIX}${HEAVY_BACKFILL_OP}`,
      DB_HOST_EXCLUSIVE_OP,
    ]) {
      await assert.rejects(
        () => dispatchDbHostInvoke(op, [], closed),
        NOT_INITIALIZED
      );
    }
    assert.deepEqual(harness.delivered, []);
  });

  it("is the seam the worker's handleInvoke actually delegates to", () => {
    assert.ok(
      readCallsInHandleInvoke().includes("dispatchDbHostInvoke"),
      "handleInvoke must dispatch through db-host-invoke-dispatch.ts"
    );
  });
});

describe("ISS-8246 M3: a write eviction is an ordinary store op", () => {
  it("forwards the eviction to the store thread instead of answering it here", async () => {
    const evictedSessionId = "session-1";
    const reason = new Error("historical import evicted");
    const storeCalls: { op: string; args: unknown[] }[] = [];
    const delivered: unknown[] = [];
    let answerStore: (outcome: unknown) => void = () => undefined;
    const storeAnswer = new Promise<unknown>((resolve) => {
      answerStore = resolve;
    });
    const deps: DbHostInvokeDeps = {
      lanes: createDbHostOpLanes(),
      isOpen: () => true,
      runOnStore: (op: string, args: unknown[]) => {
        storeCalls.push({ op, args });
        return storeAnswer;
      },
      probeUndispatchedWrite: () => {
        throw new Error("an eviction must not take the probe branch");
      },
      getInsights: () =>
        Promise.reject(new Error("an eviction must not take the cache branch")),
      deliver: (value: unknown) => {
        delivered.push(value);
      },
    };

    const dispatched = dispatchDbHostInvoke(
      CANCEL_IN_FLIGHT_WRITE_OP,
      [evictedSessionId, reason],
      deps
    );
    await turnBudget(TURN_BUDGET);

    assert.deepEqual(storeCalls, [
      { op: CANCEL_IN_FLIGHT_WRITE_OP, args: [evictedSessionId, reason] },
    ]);
    assert.deepEqual(
      delivered,
      [],
      "main must not be told an outcome the store has not reported"
    );

    answerStore(WriteQueueCancelOutcome.Queued);
    await dispatched;

    assert.deepEqual(delivered, [WriteQueueCancelOutcome.Queued]);
  });
});

describe("ISS-7256: the undispatched-write probe is answered by the dispatcher", () => {
  it("never forwards the probe, even while the store thread answers nothing", async () => {
    const storeCalls: { op: string; args: unknown[] }[] = [];
    const delivered: unknown[] = [];
    const probed: string[] = [];
    const queuedProbe: WriteDispatchProbe = {
      state: WriteDispatchState.Queued,
      taskSeq: 41,
    };
    const deps: DbHostInvokeDeps = {
      lanes: createDbHostOpLanes(),
      isOpen: () => true,
      runOnStore: (op: string, args: unknown[]) => {
        storeCalls.push({ op, args });
        return new Promise<unknown>(() => undefined);
      },
      probeUndispatchedWrite: (token: string) => {
        probed.push(token);
        return queuedProbe;
      },
      getInsights: () =>
        Promise.reject(new Error("the probe must not take the cache branch")),
      deliver: (value: unknown) => {
        delivered.push(value);
      },
    };

    await dispatchDbHostInvoke(
      UNDISPATCHED_WRITE_PROBE_OP,
      ["session-1"],
      deps
    );
    await turnBudget(TURN_BUDGET);

    assert.deepEqual(
      storeCalls,
      [],
      "the probe must never reach the thread whose blockage it asks about"
    );
    assert.deepEqual(
      probed,
      ["session-1"],
      "and the session id must survive the hop, or it answers about the wrong write"
    );
    assert.deepEqual(delivered, [queuedProbe]);
  });

  it("resolves an unusable token to Absent rather than inventing a waiter", async () => {
    const delivered: unknown[] = [];
    const probed: string[] = [];
    const deps: DbHostInvokeDeps = {
      lanes: createDbHostOpLanes(),
      isOpen: () => true,
      runOnStore: () => Promise.reject(new Error("must not forward")),
      probeUndispatchedWrite: (token: string) => {
        probed.push(token);
        return ABSENT_PROBE;
      },
      getInsights: () => Promise.reject(new Error("must not cache")),
      deliver: (value: unknown) => {
        delivered.push(value);
      },
    };

    await dispatchDbHostInvoke(UNDISPATCHED_WRITE_PROBE_OP, [42], deps);

    assert.deepEqual(probed, [""], "a non-string token is not passed through");
    assert.deepEqual(delivered, [ABSENT_PROBE]);
  });

  it("refuses before the store is open, like every other op", async () => {
    const deps: DbHostInvokeDeps = {
      lanes: createDbHostOpLanes(),
      isOpen: () => false,
      runOnStore: () => Promise.reject(new Error("must not forward")),
      probeUndispatchedWrite: () => {
        throw new Error("must not probe before open");
      },
      getInsights: () => Promise.reject(new Error("must not cache")),
      deliver: () => undefined,
    };
    await assert.rejects(
      dispatchDbHostInvoke(UNDISPATCHED_WRITE_PROBE_OP, ["s"], deps),
      NOT_INITIALIZED
    );
  });
});
