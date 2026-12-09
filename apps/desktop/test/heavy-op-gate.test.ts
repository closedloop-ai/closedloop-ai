import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { createHeavyOpGate } from "../src/main/database/db-host/heavy-op-gate.js";

const BOOM = /boom/;

describe("createHeavyOpGate", () => {
  it("never runs two gated ops concurrently (serializes heavy work)", async () => {
    const gate = createHeavyOpGate();
    let active = 0;
    let maxActive = 0;
    const order: number[] = [];

    const makeOp = (id: number) => async () => {
      active++;
      maxActive = Math.max(maxActive, active);
      await new Promise((resolve) => setTimeout(resolve, 0));
      order.push(id);
      active--;
      return id;
    };

    const results = await Promise.all([
      gate.runExclusive(makeOp(1)),
      gate.runExclusive(makeOp(2)),
      gate.runExclusive(makeOp(3)),
    ]);

    assert.equal(maxActive, 1);
    assert.deepEqual(order, [1, 2, 3]);
    assert.deepEqual(results, [1, 2, 3]);
  });

  it("propagates a task's rejection to its own caller", async () => {
    const gate = createHeavyOpGate();
    await assert.rejects(
      () => gate.runExclusive(() => Promise.reject(new Error("boom"))),
      BOOM
    );
  });

  it("does not let a rejected op wedge the gate for later ops", async () => {
    const gate = createHeavyOpGate();
    const failed = gate
      .runExclusive(() => Promise.reject(new Error("boom")))
      .catch(() => "handled");
    const after = gate.runExclusive(() => Promise.resolve("ok"));

    assert.equal(await failed, "handled");
    assert.equal(await after, "ok");
  });

  it("a slow op delays the next op until it settles (mutual exclusion holds across time)", async () => {
    const gate = createHeavyOpGate();
    const events: string[] = [];

    const slow = gate.runExclusive(async () => {
      events.push("slow:start");
      await new Promise((resolve) => setTimeout(resolve, 0));
      events.push("slow:end");
    });
    const fast = gate.runExclusive(() => {
      events.push("fast:run");
      return Promise.resolve();
    });

    await Promise.all([slow, fast]);
    assert.deepEqual(events, ["slow:start", "slow:end", "fast:run"]);
  });
});

describe("createHeavyOpGate — memory-aware admission (FEA-3150)", () => {
  it("admits a heavy op immediately when there is no memory pressure", async () => {
    const events: string[] = [];
    const gate = createHeavyOpGate({
      admit: () => {
        events.push("admit");
        return Promise.resolve();
      },
    });

    const result = await gate.runExclusive(() => {
      events.push("op");
      return Promise.resolve("done");
    });

    assert.equal(result, "done");
    assert.deepEqual(events, ["admit", "op"]);
  });

  it("defers the op while under pressure and admits it once pressure clears", async () => {
    const events: string[] = [];
    let releaseAdmit: (() => void) | undefined;
    const admitted = new Promise<void>((resolve) => {
      releaseAdmit = resolve;
    });

    const gate = createHeavyOpGate({
      admit: async () => {
        events.push("admit:enter");
        await admitted;
        events.push("admit:exit");
      },
    });

    const opDone = gate.runExclusive(() => {
      events.push("op");
      return Promise.resolve();
    });

    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.deepEqual(events, ["admit:enter"]);

    releaseAdmit?.();
    await opDone;
    assert.deepEqual(events, ["admit:enter", "admit:exit", "op"]);
  });

  it("does not deadlock: a bounded admission gate that gives up admits the op", async () => {
    let checks = 0;
    const maxChecks = 3;
    const gate = createHeavyOpGate({
      admit: async () => {
        while (checks < maxChecks) {
          checks += 1;
          await Promise.resolve();
        }
      },
    });

    const result = await gate.runExclusive(() => Promise.resolve("ran"));
    assert.equal(result, "ran");
    assert.equal(checks, maxChecks);
  });

  it("still serializes ops with admission enabled (admit runs per-op, in order)", async () => {
    const events: string[] = [];
    const gate = createHeavyOpGate({
      admit: () => {
        events.push("admit");
        return Promise.resolve();
      },
    });

    const a = gate.runExclusive(async () => {
      events.push("a:start");
      await new Promise((resolve) => setTimeout(resolve, 0));
      events.push("a:end");
    });
    const b = gate.runExclusive(() => {
      events.push("b");
      return Promise.resolve();
    });

    await Promise.all([a, b]);
    assert.deepEqual(events, ["admit", "a:start", "a:end", "admit", "b"]);
  });

  it("a rejected op does not wedge the admission gate for later ops", async () => {
    const gate = createHeavyOpGate({
      admit: () => Promise.resolve(),
    });
    const failed = gate
      .runExclusive(() => Promise.reject(new Error("boom")))
      .catch(() => "handled");
    const after = gate.runExclusive(() => Promise.resolve("ok"));

    assert.equal(await failed, "handled");
    assert.equal(await after, "ok");
  });
});
