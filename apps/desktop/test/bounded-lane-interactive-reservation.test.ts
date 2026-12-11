import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { createBoundedOpLane } from "../src/main/database/db-host/heavy-op-gate.js";

type Deferred = { promise: Promise<void>; resolve: () => void };

function deferred(): Deferred {
  let resolve: () => void = () => {};
  const promise = new Promise<void>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

function drain(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

const BACKGROUND = { background: true };

describe("bounded read lane — interactive permit reservation (ISS-6079)", () => {
  it("counts queued BACKGROUND waiters in the lane occupancy row", async () => {
    const lane = createBoundedOpLane({ limit: 2 });
    const held = deferred();
    const secondHeld = deferred();

    const running = lane.runBounded(() => held.promise, undefined, BACKGROUND);
    await drain();
    const queuedA = lane.runBounded(
      () => secondHeld.promise,
      undefined,
      BACKGROUND
    );
    const queuedB = lane.runBounded(
      async () => undefined,
      undefined,
      BACKGROUND
    );
    await drain();

    let probeWaitingOnArrival = -1;
    const probe = lane.runBounded(
      async () => undefined,
      (timing) => {
        probeWaitingOnArrival = timing.waitingOnArrival;
      },
      BACKGROUND
    );
    await drain();

    held.resolve();
    secondHeld.resolve();
    await Promise.all([running, queuedA, queuedB, probe]);

    assert.equal(
      probeWaitingOnArrival,
      2,
      `expected both queued background waiters counted, saw ${probeWaitingOnArrival}`
    );
  });

  it("holds a permit back: two background ops cannot both run at width 2", async () => {
    const lane = createBoundedOpLane({ limit: 2 });
    const first = deferred();
    const second = deferred();
    let firstStarted = false;
    let secondStarted = false;

    const firstRun = lane.runBounded(
      async () => {
        firstStarted = true;
        await first.promise;
      },
      undefined,
      BACKGROUND
    );
    const secondRun = lane.runBounded(
      async () => {
        secondStarted = true;
        await second.promise;
      },
      undefined,
      BACKGROUND
    );

    await drain();
    assert.equal(firstStarted, true, "the first background op runs");
    assert.equal(
      secondStarted,
      false,
      "the second background op is held: one permit is reserved for interactive work"
    );

    first.resolve();
    await firstRun;
    await drain();
    assert.equal(
      secondStarted,
      true,
      "the held background op runs once the first releases — held, not starved"
    );
    second.resolve();
    await secondRun;
  });

  it("admits an interactive read immediately while background work is in flight", async () => {
    const lane = createBoundedOpLane({ limit: 2 });
    const background = deferred();
    const interactive = deferred();
    let interactiveStarted = false;

    const backgroundRun = lane.runBounded(
      () => background.promise,
      undefined,
      BACKGROUND
    );
    await drain();

    const interactiveRun = lane.runBounded(async () => {
      interactiveStarted = true;
      await interactive.promise;
    });
    await drain();

    assert.equal(
      interactiveStarted,
      true,
      "the interactive read starts without waiting for the background op"
    );

    interactive.resolve();
    background.resolve();
    await Promise.all([interactiveRun, backgroundRun]);
  });

  it("gives a freed permit to a waiting interactive op ahead of an earlier-queued background op", async () => {
    const lane = createBoundedOpLane({ limit: 2 });
    const holdA = deferred();
    const holdB = deferred();
    const started: string[] = [];

    const runA = lane.runBounded(async () => {
      started.push("a");
      await holdA.promise;
    });
    const runB = lane.runBounded(async () => {
      started.push("b");
      await holdB.promise;
    });
    await drain();
    assert.deepEqual(started, ["a", "b"], "both permits are held");

    const queuedBackground = deferred();
    const queuedInteractive = deferred();
    const backgroundRun = lane.runBounded(
      async () => {
        started.push("background");
        await queuedBackground.promise;
      },
      undefined,
      BACKGROUND
    );
    const interactiveRun = lane.runBounded(async () => {
      started.push("interactive");
      await queuedInteractive.promise;
    });
    await drain();
    assert.deepEqual(started, ["a", "b"], "both newcomers are queued");

    holdA.resolve();
    await runA;
    await drain();

    assert.deepEqual(
      started,
      ["a", "b", "interactive"],
      "the freed permit went to the interactive op, not the earlier-queued background one"
    );

    queuedInteractive.resolve();
    holdB.resolve();
    await Promise.all([runB, interactiveRun]);
    await drain();
    queuedBackground.resolve();
    await backgroundRun;
  });

  it("treats an absent flag as interactive, so the lane's full width is still usable", async () => {
    const lane = createBoundedOpLane({ limit: 2 });
    const first = deferred();
    const second = deferred();
    let secondStarted = false;

    const firstRun = lane.runBounded(() => first.promise);
    const secondRun = lane.runBounded(async () => {
      secondStarted = true;
      await second.promise;
    });
    await drain();

    assert.equal(
      secondStarted,
      true,
      "two unflagged ops still occupy both permits — the default is interactive, not background"
    );

    first.resolve();
    second.resolve();
    await Promise.all([firstRun, secondRun]);
  });

  it("does not starve background work at the degenerate width 1", async () => {
    const lane = createBoundedOpLane({ limit: 1 });
    let ran = false;

    await lane.runBounded(
      () => {
        ran = true;
        return Promise.resolve();
      },
      undefined,
      BACKGROUND
    );

    assert.equal(ran, true, "a background op still runs on a width-1 lane");
  });

  it("releases a queued background op even when the lane drains through interactive traffic", async () => {
    const lane = createBoundedOpLane({ limit: 2 });
    const runningBackground = deferred();
    const queuedBackground = deferred();
    let queuedStarted = false;

    const firstRun = lane.runBounded(
      () => runningBackground.promise,
      undefined,
      BACKGROUND
    );
    await drain();

    const secondRun = lane.runBounded(
      async () => {
        queuedStarted = true;
        await queuedBackground.promise;
      },
      undefined,
      BACKGROUND
    );
    await drain();
    assert.equal(
      queuedStarted,
      false,
      "the second background op is capped out"
    );

    await lane.runBounded(() => Promise.resolve());
    await drain();
    assert.equal(
      queuedStarted,
      false,
      "an interactive op's release must not hand a permit to a capped-out background waiter"
    );

    runningBackground.resolve();
    await firstRun;
    await drain();
    assert.equal(
      queuedStarted,
      true,
      "the background op's own release wakes the queued one"
    );

    queuedBackground.resolve();
    await secondRun;
  });
});
