import assert from "node:assert/strict";
import { test } from "vitest";
import {
  createWriteQueue,
  WriteQueueCancelledError,
  WriteQueueCancelOutcome,
  WriteQueueClass,
} from "../src/main/database/write-queue.js";
import { deferred } from "./deferred.js";

const K = 4;

type HeldTask = {
  label: string;
  release: () => void;
  started: Promise<void>;
};

function enqueueHeld(
  queue: ReturnType<typeof createWriteQueue>,
  order: string[],
  label: string,
  writeClass: (typeof WriteQueueClass)[keyof typeof WriteQueueClass]
): HeldTask {
  const body = deferred<void>();
  const startedSignal = deferred<void>();
  const done = queue.run(
    () => {
      order.push(label);
      startedSignal.resolve();
      return body.promise;
    },
    undefined,
    { class: writeClass }
  );
  done.catch(() => undefined);
  return {
    label,
    release: () => body.resolve(),
    started: startedSignal.promise,
  };
}

async function driveUntil(
  tasks: HeldTask[],
  order: string[],
  stop: (order: string[]) => boolean
): Promise<void> {
  const byLabel = new Map<string, HeldTask>();
  for (const t of tasks) {
    byLabel.set(t.label, t);
  }
  const releasedCount = () => order.length;
  let guard = 0;
  const maxSteps = tasks.length + 5;
  while (!stop(order)) {
    if (guard++ > maxSteps) {
      throw new Error(
        `driveUntil exceeded ${maxSteps} steps — scheduler stalled at order=[${order.join(", ")}]`
      );
    }
    const before = releasedCount();
    const pending = tasks.filter((t) => !order.includes(t.label));
    if (pending.length === 0) {
      break;
    }
    await Promise.race(pending.map((t) => t.started));
    const head = order.at(-1);
    if (!head || order.length === before) {
      throw new Error("expected a new task to have started");
    }
    byLabel.get(head)?.release();
    await Promise.resolve();
    await Promise.resolve();
  }
}

test("ISS-4710: interactive tasks are served within K bulk tasks, not starved to the end", async () => {
  const queue = createWriteQueue();
  const order: string[] = [];

  const bulk: HeldTask[] = [];
  for (let i = 0; i < 12; i += 1) {
    bulk.push(enqueueHeld(queue, order, `bulk-${i}`, WriteQueueClass.Bulk));
  }
  const interactiveA = enqueueHeld(
    queue,
    order,
    "interactive-A",
    WriteQueueClass.Interactive
  );
  const interactiveB = enqueueHeld(
    queue,
    order,
    "interactive-B",
    WriteQueueClass.Interactive
  );

  await driveUntil(
    [...bulk, interactiveA, interactiveB],
    order,
    (o) => o.includes("interactive-A") && o.includes("interactive-B")
  );

  assert.ok(
    order.indexOf("interactive-A") >= 0,
    "interactive-A eventually ran"
  );
  const bulkBeforeSecondInteractive = order
    .slice(0, order.indexOf("interactive-B"))
    .filter((l) => l.startsWith("bulk-")).length;
  assert.ok(
    bulkBeforeSecondInteractive <= K,
    `both interactive tasks served within K=${K} bulk tasks (saw ${bulkBeforeSecondInteractive} bulk before interactive-B)`
  );

  for (const t of bulk) {
    t.release();
  }
  await queue.drain();
});

test("ISS-4710: bulk is never starved — one bulk runs after at most K interactive", async () => {
  const queue = createWriteQueue();
  const order: string[] = [];

  const interactives: HeldTask[] = [];
  for (let i = 0; i < 12; i += 1) {
    interactives.push(
      enqueueHeld(queue, order, `int-${i}`, WriteQueueClass.Interactive)
    );
  }
  const bulk = enqueueHeld(queue, order, "bulk-0", WriteQueueClass.Bulk);

  await driveUntil([...interactives, bulk], order, (o) => o.includes("bulk-0"));

  const interactiveBeforeBulk = order
    .slice(0, order.indexOf("bulk-0"))
    .filter((l) => l.startsWith("int-")).length;
  assert.ok(
    interactiveBeforeBulk <= K,
    `bulk ran after at most K=${K} interactive tasks (saw ${interactiveBeforeBulk})`
  );

  for (const t of interactives) {
    t.release();
  }
  await queue.drain();
});

test("ISS-4710: a single class runs strictly FIFO when the other class is empty", async () => {
  const queue = createWriteQueue();
  const order: number[] = [];
  const a = queue.run(() => {
    order.push(1);
    return Promise.resolve("a");
  });
  const b = queue.run(() => {
    order.push(2);
    return Promise.resolve("b");
  });
  const c = queue.run(
    () => {
      order.push(3);
      return Promise.resolve("c");
    },
    undefined,
    { class: WriteQueueClass.Bulk }
  );
  assert.equal(await a, "a");
  assert.equal(await b, "b");
  assert.equal(await c, "c");
  assert.deepEqual(order, [1, 2, 3]);
});

test("ISS-4710 (invariant preserved): only ONE task runs at a time across classes", async () => {
  const queue = createWriteQueue();
  let concurrent = 0;
  let maxConcurrent = 0;
  const bodies: ReturnType<typeof deferred<void>>[] = [];

  const makeTask = (
    writeClass: (typeof WriteQueueClass)[keyof typeof WriteQueueClass]
  ): Promise<void> => {
    const body = deferred<void>();
    bodies.push(body);
    return queue.run(
      async () => {
        concurrent += 1;
        maxConcurrent = Math.max(maxConcurrent, concurrent);
        await body.promise;
        concurrent -= 1;
      },
      undefined,
      { class: writeClass }
    );
  };

  const tasks = [
    makeTask(WriteQueueClass.Bulk),
    makeTask(WriteQueueClass.Interactive),
    makeTask(WriteQueueClass.Bulk),
    makeTask(WriteQueueClass.Interactive),
  ];
  for (const body of bodies) {
    await Promise.resolve();
    body.resolve();
    await Promise.resolve();
  }
  await Promise.all(tasks);
  assert.equal(
    maxConcurrent,
    1,
    "the two-class scheduler never raises concurrency above one"
  );
});

test("ISS-4710 (@whitlockk, production loop shape): an interactive sync write completes before the serial rebuild loop finishes", async () => {
  const queue = createWriteQueue();
  const order: string[] = [];
  const rebuildSessionCount = 8;

  const cooperativeDelay = (): Promise<void> =>
    new Promise((resolve) => setTimeout(resolve, 0));

  let interactiveSettled = false;
  let rebuildLoopSettled = false;

  const interactive = queue
    .run(
      () => {
        order.push("interactive");
        return Promise.resolve();
      },
      "session-x",
      { class: WriteQueueClass.Interactive }
    )
    .then(() => {
      interactiveSettled = true;
    });

  const rebuildLoop = (async () => {
    for (let i = 0; i < rebuildSessionCount; i += 1) {
      await queue.run(
        () => {
          order.push(`rebuild-${i}`);
          return Promise.resolve();
        },
        undefined,
        { class: WriteQueueClass.Bulk }
      );
      await cooperativeDelay();
    }
  })().then(() => {
    rebuildLoopSettled = true;
  });

  await Promise.all([interactive, rebuildLoop]);
  await queue.drain();

  assert.equal(interactiveSettled, true, "the interactive write ran");
  assert.equal(rebuildLoopSettled, true, "the rebuild loop finished");
  const interactiveIndex = order.indexOf("interactive");
  const lastRebuildIndex = order.lastIndexOf(
    `rebuild-${rebuildSessionCount - 1}`
  );
  assert.ok(
    interactiveIndex >= 0 && interactiveIndex < lastRebuildIndex,
    `interactive completed before the rebuild loop finished (interactive at ${interactiveIndex}, last rebuild at ${lastRebuildIndex}, order=[${order.join(", ")}])`
  );
  const bulkBeforeInteractive = order
    .slice(0, interactiveIndex)
    .filter((l) => l.startsWith("rebuild-")).length;
  assert.ok(
    bulkBeforeInteractive <= K,
    `interactive served within K=${K} rebuild writes (saw ${bulkBeforeInteractive} before it)`
  );
});

test("ISS-4710 (ISS-4572 preserved): cancellation + real-settle tail still hold with the two-class scheduler", async () => {
  const queue = createWriteQueue();
  const wedgedBulk = deferred<string>();
  let successorStarted = false;
  const successorSignal = deferred<void>();

  const poison = queue.run(() => wedgedBulk.promise, "poison", {
    class: WriteQueueClass.Bulk,
  });
  poison.catch(() => undefined);
  const successor = queue.run(
    () => {
      successorStarted = true;
      successorSignal.resolve();
      return Promise.resolve("ok");
    },
    "successor",
    { class: WriteQueueClass.Interactive }
  );

  await Promise.resolve();
  await Promise.resolve();
  assert.equal(
    queue.cancel("poison"),
    WriteQueueCancelOutcome.Running,
    "evicted the wedged bulk task, reported as the DISPATCHED head"
  );
  await assert.rejects(poison, (e) => e instanceof WriteQueueCancelledError);

  await Promise.resolve();
  await Promise.resolve();
  assert.equal(
    successorStarted,
    false,
    "successor waits for the abandoned write to truly settle"
  );

  wedgedBulk.resolve("late");
  await successorSignal.promise;
  assert.equal(successorStarted, true, "successor ran after the real settle");
  assert.equal(await successor, "ok");
});
