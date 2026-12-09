import assert from "node:assert/strict";
import { test } from "vitest";
import {
  createWriteQueue,
  WriteDispatchState,
  WriteQueueCancelledError,
  WriteQueueCancelOutcome,
  WriteQueueClass,
} from "../src/main/database/write-queue.js";
import { deferred } from "./deferred.js";

test("ISS-4572: without eviction, tasks run FIFO and each result is returned", async () => {
  const queue = createWriteQueue();
  const order: number[] = [];
  const a = queue.run(() => {
    order.push(1);
    return Promise.resolve("a");
  }, "a");
  const b = queue.run(() => {
    order.push(2);
    return Promise.resolve("b");
  }, "b");
  assert.equal(await a, "a");
  assert.equal(await b, "b");
  assert.deepEqual(order, [1, 2]);
});

test("ISS-4572: a wedged task is evicted BY ITS TOKEN so the NEXT queued write proceeds (not parked)", async () => {
  const queue = createWriteQueue();
  const wedged = deferred<string>();
  let laterRan = false;
  const laterCompleted = deferred<void>();

  const poison = queue.run(() => wedged.promise, "poison-session");
  poison.catch(() => undefined);

  const later = queue.run(() => {
    laterRan = true;
    laterCompleted.resolve();
    return Promise.resolve("later");
  }, "later-session");

  await Promise.resolve();
  await Promise.resolve();
  assert.equal(laterRan, false, "the later write is parked behind the wedge");

  const evicted = queue.cancel("poison-session");
  assert.equal(
    evicted,
    WriteQueueCancelOutcome.Running,
    "the wedged task was evicted by its token, and reported as the DISPATCHED head"
  );
  await assert.rejects(poison, (e) => e instanceof WriteQueueCancelledError);

  wedged.resolve("abandoned-but-settles");
  await laterCompleted.promise;
  assert.equal(laterRan, true, "the later write ran after eviction");
  assert.equal(await later, "later");
});

test("ISS-4572 (WRONG-VICTIM regression): cancel never evicts a DIFFERENT owner's running head", async () => {
  const queue = createWriteQueue();
  const healthyBody = deferred<string>();
  let healthyRejected = false;
  const healthy = queue.run(() => healthyBody.promise, "healthy-session");
  healthy.catch(() => {
    healthyRejected = true;
  });

  await Promise.resolve();
  const evicted = queue.cancel("timed-out-session");
  assert.equal(
    evicted,
    WriteQueueCancelOutcome.None,
    "cancel for a non-owner token evicts nothing — no wrong victim"
  );

  healthyBody.resolve("healthy");
  assert.equal(await healthy, "healthy");
  assert.equal(healthyRejected, false, "the healthy head was never rejected");
});

test("ISS-4572 (SPLIT-WRITE regression): the successor does not start until the evicted task's work truly settles", async () => {
  const queue = createWriteQueue();
  const wedgedTxn = deferred<string>();
  let successorStarted = false;
  const successorStartedSignal = deferred<void>();

  const wedged = queue.run(() => wedgedTxn.promise, "wedged");
  wedged.catch(() => undefined);
  const successor = queue.run(() => {
    successorStarted = true;
    successorStartedSignal.resolve();
    return Promise.resolve("successor");
  }, "successor");

  await Promise.resolve();
  await Promise.resolve();

  assert.equal(queue.cancel("wedged"), WriteQueueCancelOutcome.Running);
  await assert.rejects(wedged, (e) => e instanceof WriteQueueCancelledError);

  await Promise.resolve();
  await Promise.resolve();
  assert.equal(
    successorStarted,
    false,
    "the successor waits for the abandoned transaction to truly settle"
  );

  wedgedTxn.resolve("done-late");
  await successorStartedSignal.promise;
  assert.equal(
    successorStarted,
    true,
    "the successor ran after the real settle"
  );
  assert.equal(await successor, "successor");
});

test("ISS-4572: cancel is a no-op for an unknown token (nothing to evict)", () => {
  const queue = createWriteQueue();
  assert.equal(
    queue.cancel("nobody"),
    WriteQueueCancelOutcome.None,
    "no task owned by this token"
  );
});

test("ISS-4572: an untagged task is never evictable", async () => {
  const queue = createWriteQueue();
  const body = deferred<string>();
  const untagged = queue.run(() => body.promise);
  await Promise.resolve();
  assert.equal(
    queue.cancel("anything"),
    WriteQueueCancelOutcome.None,
    "untagged task is invisible"
  );
  body.resolve("ok");
  assert.equal(await untagged, "ok");
});

test("ISS-4572: a not-yet-running queued task is evictable by token before it dispatches", async () => {
  const queue = createWriteQueue();
  const headBody = deferred<string>();
  let queuedRan = false;

  const head = queue.run(() => headBody.promise, "head");
  const queued = queue.run(() => {
    queuedRan = true;
    return Promise.resolve("queued");
  }, "queued-session");
  queued.catch(() => undefined);

  await Promise.resolve();
  assert.equal(queue.cancel("queued-session"), WriteQueueCancelOutcome.Queued);
  await assert.rejects(queued, (e) => e instanceof WriteQueueCancelledError);

  headBody.resolve("head");
  assert.equal(await head, "head");
  await queue.drain();
  assert.equal(queuedRan, false, "an evicted queued task never runs its fn");
});

test("ISS-4572: cancel uses a custom reason when supplied", async () => {
  const queue = createWriteQueue();
  const wedged = deferred<string>();
  const reason = new Error("evicted after 2m");
  const poison = queue.run(() => wedged.promise, "poison");
  await Promise.resolve();
  queue.cancel("poison", reason);
  await assert.rejects(poison, (e) => e === reason);
  wedged.resolve("late");
});

test("ISS-4572: a late settle of an evicted task neither re-settles it nor takes a later victim", async () => {
  const queue = createWriteQueue();
  const wedged = deferred<string>();
  const secondStarted = deferred<void>();
  const secondBody = deferred<string>();

  const first = queue.run(() => wedged.promise, "first");
  first.catch(() => undefined);
  const second = queue.run(() => {
    secondStarted.resolve();
    return secondBody.promise;
  }, "second");

  await Promise.resolve();
  assert.equal(queue.cancel("first"), WriteQueueCancelOutcome.Running);
  await assert.rejects(first, (e) => e instanceof WriteQueueCancelledError);

  wedged.resolve("ignored-late");
  await secondStarted.promise;
  assert.equal(
    queue.cancel("first"),
    WriteQueueCancelOutcome.None,
    "no re-eviction of a settled task"
  );
  secondBody.resolve("second");
  assert.equal(await second, "second");
});

test("ISS-4710 (@whitlockk, global-order): cancel evicts the OLDER bulk task, not a newer same-token interactive one", async () => {
  const queue = createWriteQueue();
  const headBody = deferred<string>();
  const head = queue.run(() => headBody.promise, "other-session");
  head.catch(() => undefined);
  await Promise.resolve();

  const olderBulk = queue.run(() => Promise.resolve("older-bulk"), "victim", {
    class: WriteQueueClass.Bulk,
  });
  olderBulk.catch(() => undefined);
  const newerInteractive = queue.run(
    () => Promise.resolve("newer-interactive"),
    "victim",
    { class: WriteQueueClass.Interactive }
  );

  assert.equal(
    queue.cancel("victim"),
    WriteQueueCancelOutcome.Queued,
    "a victim task was evicted, and it had never dispatched"
  );
  await assert.rejects(
    olderBulk,
    (e) => e instanceof WriteQueueCancelledError,
    "the older bulk task (global-earliest) was the victim"
  );
  headBody.resolve("head-done");
  assert.equal(
    await newerInteractive,
    "newer-interactive",
    "the newer same-token interactive task was NOT evicted"
  );
  await queue.drain();
});

test("ISS-4710 (@whitlockk, global-order): cancel evicts the RUNNING wedge over a newer queued same-token task", async () => {
  const queue = createWriteQueue();
  const wedged = deferred<string>();
  const runningWedge = queue.run(() => wedged.promise, "victim", {
    class: WriteQueueClass.Bulk,
  });
  runningWedge.catch(() => undefined);
  await Promise.resolve();
  await Promise.resolve();

  const newerQueued = queue.run(() => Promise.resolve("newer"), "victim", {
    class: WriteQueueClass.Interactive,
  });
  newerQueued.catch(() => undefined);

  assert.equal(
    queue.cancel("victim"),
    WriteQueueCancelOutcome.Running,
    "a victim was evicted, and it was the DISPATCHED head"
  );
  await assert.rejects(
    runningWedge,
    (e) => e instanceof WriteQueueCancelledError,
    "the running wedge (global-earliest) was cancelled, not the newer queued task"
  );
  wedged.resolve("abandoned-settles");
  assert.equal(await newerQueued, "newer", "the newer queued task survived");
  await queue.drain();
});

test("ISS-7256: probeUndispatchedTask distinguishes a WAITER from the running head, and evicts nothing", async () => {
  const queue = createWriteQueue();
  const head = deferred<string>();
  const waiter = deferred<string>();
  const running = queue.run(() => head.promise, "head-owner");
  const queued = queue.run(() => waiter.promise, "waiting-owner");
  const waiting = queue.probeUndispatchedTask("waiting-owner");
  assert.equal(
    waiting.state,
    WriteDispatchState.Queued,
    "a task queued behind another owner's write has never dispatched"
  );
  assert.equal(
    queue.probeUndispatchedTask("head-owner").state,
    WriteDispatchState.Dispatched,
    "the running head HAS dispatched, so it is the wedge and not a waiter"
  );
  assert.deepEqual(
    queue.probeUndispatchedTask("nobody"),
    { state: WriteDispatchState.Absent, taskSeq: null },
    "an owner with no live task is Absent, never reported as waiting"
  );
  head.resolve("head");
  assert.equal(await running, "head");
  assert.equal(
    queue.probeUndispatchedTask("waiting-owner").state,
    WriteDispatchState.Dispatched,
    "once the writer advances the waiter dispatches, so it stops reading as queued"
  );
  waiter.resolve("waiter");
  assert.equal(await queued, "waiter");
});

test("ISS-7256: a same-owner successor reports a DIFFERENT taskSeq, so a stale 'queued' is detectable", async () => {
  const queue = createWriteQueue();
  const firstBlocker = deferred<string>();
  const secondBlocker = deferred<string>();
  const first = deferred<string>();
  const second = deferred<string>();
  const blockingOne = queue.run(() => firstBlocker.promise, "other-owner");
  const groupOne = queue.run(() => first.promise, "importer");
  const observed = queue.probeUndispatchedTask("importer");
  assert.equal(observed.state, WriteDispatchState.Queued);

  firstBlocker.resolve("blocker-one");
  assert.equal(await blockingOne, "blocker-one");
  first.resolve("one");
  assert.equal(await groupOne, "one");
  const blockingTwo = queue.run(() => secondBlocker.promise, "other-owner");
  const groupTwo = queue.run(() => second.promise, "importer");
  const later = queue.probeUndispatchedTask("importer");

  assert.equal(
    later.state,
    WriteDispatchState.Queued,
    "the successor is itself a fresh waiter, so the STATE alone repeats"
  );
  assert.notEqual(
    later.taskSeq,
    observed.taskSeq,
    "but it is a different task, and taskSeq is what says so"
  );
  secondBlocker.resolve("blocker-two");
  assert.equal(await blockingTwo, "blocker-two");
  second.resolve("two");
  assert.equal(await groupTwo, "two");
});

test("ISS-7256: the observer reports queued/dispatched/settled, and dispatched lands BEFORE the task body runs", async () => {
  const seen: string[] = [];
  const queue = createWriteQueue((token, phase) =>
    seen.push(`${token}:${phase}`)
  );
  const work = deferred<string>();
  const task = queue.run(() => {
    seen.push("owner:fn-entered");
    return work.promise;
  }, "owner");
  assert.deepEqual(seen, ["owner:queued", "owner:dispatched"]);
  work.resolve("done");
  assert.equal(await task, "done");
  assert.deepEqual(seen, [
    "owner:queued",
    "owner:dispatched",
    "owner:fn-entered",
    "owner:settled",
  ]);
});

test("ISS-7256: the observer ignores untagged tasks and never lets a throwing observer cost a write", async () => {
  const seen: string[] = [];
  const queue = createWriteQueue((token, phase) => {
    seen.push(`${token}:${phase}`);
    throw new Error("observer is broken");
  });
  assert.equal(await queue.run(() => Promise.resolve("untagged")), "untagged");
  assert.deepEqual(seen, [], "an untagged task is not reported");
  assert.equal(await queue.run(() => Promise.resolve("ok"), "owner"), "ok");
  assert.deepEqual(seen, ["owner:queued", "owner:dispatched", "owner:settled"]);
});
