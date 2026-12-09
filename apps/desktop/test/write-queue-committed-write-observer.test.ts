import assert from "node:assert/strict";
import { test } from "vitest";
import {
  createWriteQueue,
  withCommittedWriteObserver,
} from "../src/main/database/write-queue.js";

test("ISS-7110: notify fires after a committed task and not after a rejected one", async () => {
  const queue = createWriteQueue();
  let notified = 0;
  const observed = withCommittedWriteObserver(queue, () => {
    notified += 1;
  });

  assert.equal(await observed.run(() => Promise.resolve("ok")), "ok");
  assert.equal(notified, 1);

  await assert.rejects(observed.run(() => Promise.reject(new Error("boom"))));
  assert.equal(notified, 1, "a rejected write must not notify");
});

test("ISS-7110: a synchronously throwing notify never fails the committed write", async () => {
  const queue = createWriteQueue();
  const observed = withCommittedWriteObserver(queue, () => {
    throw new Error("observer bug");
  });

  assert.equal(await observed.run(() => Promise.resolve(41)), 41);
});

test("ISS-7110: an async rejecting notify neither fails the write nor floats an unhandled rejection", async () => {
  const queue = createWriteQueue();
  const observed = withCommittedWriteObserver(queue, () =>
    Promise.reject(new Error("async observer bug"))
  );

  const floated: unknown[] = [];
  const capture = (reason: unknown): void => {
    floated.push(reason);
  };
  process.on("unhandledRejection", capture);
  try {
    assert.equal(
      await observed.run(() => Promise.resolve("still ok")),
      "still ok"
    );
    await new Promise((resolve) => {
      setImmediate(() => setImmediate(resolve));
    });
    assert.deepEqual(floated, [], "observer rejection must be absorbed");
  } finally {
    process.removeListener("unhandledRejection", capture);
  }
});
