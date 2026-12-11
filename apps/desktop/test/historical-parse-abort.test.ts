import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { test } from "vitest";
import { createUtilityProcessHistoricalParseRunner } from "../src/main/collectors/engine/utility-process-historical-parse-runner.js";
import { Harness } from "../src/main/collectors/types.js";

const ABORTED_PATTERN = /aborted/;
const STOPPED_BEFORE_DISPATCH_PATTERN = /stopped before dispatch/;

class FakeUtilityProcess extends EventEmitter {
  readonly stderr = new EventEmitter();
  readonly messages: Array<{ requestId: string }> = [];
  killed = false;

  postMessage(message: { requestId: string }): void {
    this.messages.push(message);
  }

  kill(): void {
    this.killed = true;
    this.emit("exit", 0);
  }
}

test("ISS-4444: abortInFlightParse rejects the in-flight parse and kills the worker", async () => {
  const children: FakeUtilityProcess[] = [];
  const runner = createUtilityProcessHistoricalParseRunner({
    forkWorker: () => {
      const child = new FakeUtilityProcess();
      children.push(child);
      return child;
    },
  });

  const pending = runner.parseSource(Harness.Claude, "/tmp/poison.jsonl");
  await Promise.resolve();
  await Promise.resolve();
  const child = children[0];
  assert.ok(child);
  assert.equal(child.killed, false);

  runner.abortInFlightParse();

  await assert.rejects(pending, ABORTED_PATTERN);
  assert.equal(child.killed, true, "the wedged worker was killed");

  const next = runner.parseSource(Harness.Claude, "/tmp/next.jsonl");
  next.catch(() => undefined);
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(
    children.length,
    2,
    "a fresh worker was spawned after the abort"
  );
  runner.stop();
  await assert.rejects(next);
});

test("ISS-4444: concurrent parseSource calls are serialized so an abort discards only the timed-out request", async () => {
  const children: FakeUtilityProcess[] = [];
  const runner = createUtilityProcessHistoricalParseRunner({
    forkWorker: () => {
      const child = new FakeUtilityProcess();
      children.push(child);
      return child;
    },
  });

  const poison = runner.parseSource(Harness.Claude, "/tmp/poison.jsonl");
  poison.catch(() => undefined);
  const healthy = runner.parseSource(Harness.Codex, "/tmp/healthy.jsonl");
  healthy.catch(() => undefined);

  await Promise.resolve();
  await Promise.resolve();

  assert.equal(children.length, 1, "only one worker child was spawned");
  const child = children[0];
  assert.ok(child);
  assert.equal(
    child.messages.length,
    1,
    "only the first request was posted to the worker (the second is queued)"
  );
  assert.equal(child.messages[0]?.requestId, "historical-parse-1");

  runner.abortInFlightParse();
  await assert.rejects(poison, ABORTED_PATTERN);
  assert.equal(child.killed, true);

  await Promise.resolve();
  await Promise.resolve();
  assert.equal(
    children.length,
    2,
    "the queued healthy parse spawned a fresh worker"
  );
  const fresh = children[1];
  assert.ok(fresh);
  assert.equal(
    fresh.messages.length,
    1,
    "the healthy request reached the fresh worker"
  );

  runner.stop();
  await assert.rejects(healthy);
});

test("ISS-4444: abortInFlightParse is a safe no-op when no worker is active", () => {
  const runner = createUtilityProcessHistoricalParseRunner({
    forkWorker: () => new FakeUtilityProcess(),
  });
  assert.doesNotThrow(() => runner.abortInFlightParse());
  runner.stop();
});

test("ISS-4572 (davetho / whitlockk review): stop() invalidates a turn queued behind the dispatch tail so it does NOT fork a worker after shutdown", async () => {
  const children: FakeUtilityProcess[] = [];
  const runner = createUtilityProcessHistoricalParseRunner({
    forkWorker: () => {
      const child = new FakeUtilityProcess();
      children.push(child);
      return child;
    },
  });

  const first = runner.parseSource(Harness.Claude, "/tmp/first.jsonl");
  first.catch(() => undefined);
  const queued = runner.parseSource(Harness.Codex, "/tmp/queued.jsonl");
  queued.catch(() => undefined);

  await Promise.resolve();
  await Promise.resolve();
  assert.equal(children.length, 1, "only the first turn spawned a worker");

  runner.stop();
  await assert.rejects(first);
  await assert.rejects(queued, STOPPED_BEFORE_DISPATCH_PATTERN);

  await Promise.resolve();
  await Promise.resolve();
  assert.equal(
    children.length,
    1,
    "no worker was forked for the queued turn after stop()"
  );

  const afterStop = runner.parseSource(Harness.Claude, "/tmp/after.jsonl");
  afterStop.catch(() => undefined);
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(
    children.length,
    2,
    "a parseSource after stop() dispatches on a fresh worker"
  );
  runner.stop();
  await assert.rejects(afterStop);
});

test("ISS-4572 (whitlockk review): the second real runner turn dispatches (fires onDispatch) only AFTER the first settles", async () => {
  const children: FakeUtilityProcess[] = [];
  const runner = createUtilityProcessHistoricalParseRunner({
    forkWorker: () => {
      const child = new FakeUtilityProcess();
      children.push(child);
      return child;
    },
  });

  const dispatchOrder: string[] = [];
  const first = runner.parseSource(Harness.Claude, "/tmp/first.jsonl", () =>
    dispatchOrder.push("first")
  );
  first.catch(() => undefined);
  const second = runner.parseSource(Harness.Codex, "/tmp/second.jsonl", () =>
    dispatchOrder.push("second")
  );
  second.catch(() => undefined);

  await Promise.resolve();
  await Promise.resolve();
  assert.deepEqual(
    dispatchOrder,
    ["first"],
    "only the first turn armed its deadline; the queued second has not"
  );
  assert.equal(children.length, 1, "one shared worker so far");

  runner.abortInFlightParse();
  await assert.rejects(first, ABORTED_PATTERN);
  await Promise.resolve();
  await Promise.resolve();

  assert.deepEqual(
    dispatchOrder,
    ["first", "second"],
    "the second turn's onDispatch fired only after the first settled"
  );
  assert.equal(children.length, 2, "the second turn spawned its own worker");

  runner.stop();
  await assert.rejects(second);
});
