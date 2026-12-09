import assert from "node:assert/strict";
import { test } from "vitest";
import { DbHostClient } from "../src/main/database/db-host/db-host-client.js";
import {
  DbHostRequestKind,
  DbHostResponseKind,
} from "../src/main/database/db-host/db-host-protocol.js";
import { MAX_DB_HOST_RESTART_ATTEMPTS } from "../src/main/database/db-host/db-host-restart-budget.js";
import type { DbHostExitDiagnostics } from "../src/main/telemetry/telemetry-protocol.js";
import { isRecoverableDbHostExitError } from "../src/shared/db-host-exit-error.js";
import type {
  DbHostChildExitListener,
  DbHostChildListenerArgs,
  DbHostChildMessageListener,
} from "./db-host-fake-child-support.js";
import { nodeTestTimers } from "./support/node-test-fake-timers.js";

const MICROTASK_DRAIN_TURNS = 50;
const LADDER_SETTLE_MS = 900_000;
const EXPECTED_CEILING = 8;
const EXHAUSTED_LOG_RE = /restart ladder exhausted after \d+ attempt\(s\)/;
const UNAVAILABLE_RE =
  /db-host is unavailable after \d+ failed restart attempts/;

function makeFakeChild() {
  const posted: { kind: string; id?: number }[] = [];
  let exitListener: DbHostChildExitListener | undefined;
  let messageListener: DbHostChildMessageListener | undefined;
  const child = {
    stderr: null,
    on(...args: DbHostChildListenerArgs): unknown {
      if (args[0] === "exit") {
        exitListener = args[1];
      } else {
        messageListener = args[1];
      }
      return child;
    },
    postMessage(message: { kind: string; id?: number }) {
      posted.push(message);
    },
    kill() {},
  };
  return {
    child,
    posted,
    exit(code: number | null) {
      exitListener?.(code);
    },
    ready() {
      const initId = posted.find((m) => m.kind === DbHostRequestKind.Init)?.id;
      messageListener?.({ kind: DbHostResponseKind.Ready, id: initId });
    },
  };
}

async function drainMicrotasks(): Promise<void> {
  for (let turn = 0; turn < MICROTASK_DRAIN_TURNS; turn++) {
    await Promise.resolve();
  }
}

function makeStillbornChild(exitCode: number) {
  const stillborn = makeFakeChild();
  const realPost = stillborn.child.postMessage.bind(stillborn.child);
  stillborn.child.postMessage = (message: { kind: string; id?: number }) => {
    realPost(message);
    if (message.kind === DbHostRequestKind.Init) {
      stillborn.exit(exitCode);
    }
  };
  return stillborn;
}

function makeAlwaysFailingLadder() {
  const first = makeFakeChild();
  const logs: string[] = [];
  const exhausted: DbHostExitDiagnostics[] = [];
  let forkCount = 0;
  const client = new DbHostClient({
    onEmit: () => {},
    onLog: (message) => logs.push(message),
    onRestartExhausted: (event) => exhausted.push(event),
    fork: () => {
      forkCount += 1;
      return forkCount === 1 ? first.child : makeStillbornChild(1).child;
    },
  });
  return { client, first, logs, exhausted, forkCount: () => forkCount };
}

test("the restart ladder stops at its ceiling instead of re-forking forever", async () => {
  nodeTestTimers.enable(["setTimeout"]);
  try {
    const ladder = makeAlwaysFailingLadder();
    const started = ladder.client.start({ dataDir: "/tmp/db" });
    ladder.first.ready();
    await started;
    assert.equal(ladder.forkCount(), 1, "the first child forked");

    ladder.first.exit(1);
    for (let round = 0; round < EXPECTED_CEILING * 3; round++) {
      nodeTestTimers.tick(LADDER_SETTLE_MS);
      await drainMicrotasks();
    }

    assert.equal(
      ladder.forkCount(),
      1 + EXPECTED_CEILING,
      "the ladder armed exactly the ceiling's worth of restart attempts"
    );
    assert.equal(
      MAX_DB_HOST_RESTART_ATTEMPTS,
      EXPECTED_CEILING,
      "the shipped ceiling is the one this suite was written against"
    );
    assert.ok(
      ladder.logs.some((line) => EXHAUSTED_LOG_RE.test(line)),
      `the ladder reported giving up; saw: ${ladder.logs.join(" | ")}`
    );
  } finally {
    nodeTestTimers.reset();
  }
});

test("exhaustion raises the monitored terminal event exactly once", async () => {
  nodeTestTimers.enable(["setTimeout"]);
  try {
    const ladder = makeAlwaysFailingLadder();
    const started = ladder.client.start({ dataDir: "/tmp/db" });
    ladder.first.ready();
    await started;
    ladder.first.exit(1);
    for (let round = 0; round < EXPECTED_CEILING * 3; round++) {
      nodeTestTimers.tick(LADDER_SETTLE_MS);
      await drainMicrotasks();
    }

    assert.equal(
      ladder.exhausted.length,
      1,
      "the terminal state is reported once, not once per later tick"
    );
    assert.equal(
      ladder.exhausted[0].exitCode,
      1,
      "the terminal event carries the code the host last died with"
    );
    assert.equal(
      ladder.exhausted[0].restartAttempts,
      EXPECTED_CEILING,
      "the terminal event reports how many attempts were actually made"
    );
  } finally {
    nodeTestTimers.reset();
  }
});

test("a call made after exhaustion rejects as NOT recoverable", async () => {
  nodeTestTimers.enable(["setTimeout"]);
  try {
    const ladder = makeAlwaysFailingLadder();
    const started = ladder.client.start({ dataDir: "/tmp/db" });
    ladder.first.ready();
    await started;
    ladder.first.exit(1);
    for (let round = 0; round < EXPECTED_CEILING * 3; round++) {
      nodeTestTimers.tick(LADDER_SETTLE_MS);
      await drainMicrotasks();
    }

    const rejection = await ladder.client.invoke("sessions.count", []).then(
      () => null,
      (error: unknown) => error
    );
    assert.ok(rejection instanceof Error, "the call rejected");
    assert.match(rejection.message, UNAVAILABLE_RE);
    assert.equal(
      isRecoverableDbHostExitError(rejection),
      false,
      "the terminal rejection must not claim a replacement is coming"
    );
  } finally {
    nodeTestTimers.reset();
  }
});

test("a call queued when the ladder gives up rejects instead of hanging", async () => {
  nodeTestTimers.enable(["setTimeout"]);
  try {
    const ladder = makeAlwaysFailingLadder();
    const started = ladder.client.start({ dataDir: "/tmp/db" });
    ladder.first.ready();
    await started;
    ladder.first.exit(1);

    let settled: unknown = "pending";
    ladder.client.invoke("sessions.count", []).then(
      (value) => {
        settled = value;
      },
      (error: unknown) => {
        settled = error;
      }
    );

    for (let round = 0; round < EXPECTED_CEILING * 3; round++) {
      nodeTestTimers.tick(LADDER_SETTLE_MS);
      await drainMicrotasks();
    }

    assert.ok(
      settled instanceof Error,
      "the queued call settled rather than hanging on a promise nothing re-arms"
    );
    assert.equal(isRecoverableDbHostExitError(settled), false);
  } finally {
    nodeTestTimers.reset();
  }
});

test("a healthy restart resets the tally, so the ceiling is per-run", async () => {
  nodeTestTimers.enable(["setTimeout"]);
  try {
    const children = Array.from(
      { length: EXPECTED_CEILING * 2 + 2 },
      makeFakeChild
    );
    const logs: string[] = [];
    let forkCount = 0;
    const client = new DbHostClient({
      onEmit: () => {},
      onLog: (message) => logs.push(message),
      fork: () => children[Math.min(forkCount++, children.length - 1)].child,
    });

    const started = client.start({ dataDir: "/tmp/db" });
    children[0].ready();
    await started;

    for (let bounce = 1; bounce <= EXPECTED_CEILING * 2; bounce++) {
      children[bounce - 1].exit(1);
      nodeTestTimers.tick(LADDER_SETTLE_MS);
      await drainMicrotasks();
      children[bounce].ready();
      await drainMicrotasks();
    }

    assert.equal(
      forkCount,
      EXPECTED_CEILING * 2 + 1,
      "every bounce was still re-forked"
    );
    assert.ok(
      !logs.some((line) => EXHAUSTED_LOG_RE.test(line)),
      `a recovering host must never exhaust the ladder; saw: ${logs.join(" | ")}`
    );

    const live = children[EXPECTED_CEILING * 2];
    client.invoke("sessions.count", []).catch(() => undefined);
    await drainMicrotasks();
    assert.ok(
      live.posted.some((m) => m.kind === DbHostRequestKind.Invoke),
      "the healed client still forwards calls to its live child"
    );
  } finally {
    nodeTestTimers.reset();
  }
});
