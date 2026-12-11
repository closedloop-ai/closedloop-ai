import assert from "node:assert/strict";
import { test } from "vitest";
import { DbHostClient } from "../src/main/database/db-host/db-host-client.js";
import {
  DbHostRequestKind,
  DbHostResponseKind,
} from "../src/main/database/db-host/db-host-protocol.js";
import type { DbHostExitDiagnostics } from "../src/main/telemetry/telemetry-protocol.js";
import type {
  DbHostChildExitListener,
  DbHostChildListenerArgs,
  DbHostChildMessageListener,
} from "./db-host-fake-child-support.js";
import { nodeTestTimers } from "./support/node-test-fake-timers.js";

const MICROTASK_DRAIN_TURNS = 50;
const LADDER_SETTLE_MS = 600_000;
const RESTARTING_IN_RE = /restarting in \d+ms$/;
const EXITED_RE = /db-host exited/;
const STORM_ALREADY_IN_FLIGHT_RE = /a restart is already in flight$/;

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
    resolveLastInvoke(value: unknown) {
      const invokeId = posted
        .filter((m) => m.kind === DbHostRequestKind.Invoke)
        .at(-1)?.id;
      messageListener?.({
        kind: DbHostResponseKind.Result,
        id: invokeId,
        ok: true,
        value,
      });
    },
  };
}

async function drainMicrotasks(): Promise<void> {
  for (let turn = 0; turn < MICROTASK_DRAIN_TURNS; turn++) {
    await Promise.resolve();
  }
}

async function driveToReadyThenExitWindow(options: {
  onUnexpectedExit?: (event: DbHostExitDiagnostics) => void;
  onLog?: (message: string) => void;
}) {
  const children = [makeFakeChild(), makeFakeChild(), makeFakeChild()];
  let spawnCount = 0;
  const client = new DbHostClient({
    onEmit: () => {},
    onLog: options.onLog ?? (() => {}),
    onUnexpectedExit: options.onUnexpectedExit,
    fork: () => children[Math.min(spawnCount++, children.length - 1)].child,
  });

  const started = client.start({ dataDir: "/tmp/db" });
  children[0].ready();
  await started;

  children[0].exit(0);
  nodeTestTimers.tick(1000);
  const replacementForkCount = spawnCount;

  children[1].ready();
  children[1].exit(0);
  await drainMicrotasks();

  return {
    client,
    children,
    replacementForkCount,
    spawnCount: () => spawnCount,
  };
}

test("a replacement that dies in its own Ready turn still gets re-forked", async () => {
  nodeTestTimers.enable(["setTimeout"]);
  try {
    const driven = await driveToReadyThenExitWindow({});
    assert.equal(
      driven.replacementForkCount,
      2,
      "the ladder forked a replacement"
    );

    nodeTestTimers.tick(LADDER_SETTLE_MS);
    assert.equal(
      driven.spawnCount(),
      3,
      "the ladder re-armed and forked a third child"
    );
  } finally {
    nodeTestTimers.reset();
  }
});

test("service recovers after a replacement dies in its own Ready turn", async () => {
  nodeTestTimers.enable(["setTimeout"]);
  try {
    const driven = await driveToReadyThenExitWindow({});
    assert.equal(
      driven.replacementForkCount,
      2,
      "the ladder forked a replacement"
    );
    nodeTestTimers.tick(LADDER_SETTLE_MS);

    const recovered = driven.client.invoke("sessions.count", []);
    driven.children[2].ready();
    await drainMicrotasks();
    assert.ok(
      driven.children[2].posted.some(
        (m) => m.kind === DbHostRequestKind.Invoke
      ),
      "the queued invoke reached the healed replacement"
    );
    driven.children[2].resolveLastInvoke(7);
    assert.equal(
      await recovered,
      7,
      "the queued invoke resolves after healing"
    );
  } finally {
    nodeTestTimers.reset();
  }
});

test("the self-re-armed retry waits the ESCALATED crash backoff", async () => {
  nodeTestTimers.enable(["setTimeout"]);
  try {
    const driven = await driveToReadyThenExitWindow({});
    assert.equal(
      driven.replacementForkCount,
      2,
      "the ladder forked a replacement"
    );

    nodeTestTimers.tick(1999);
    assert.equal(
      driven.spawnCount(),
      2,
      "no re-fork before the escalated backoff elapses"
    );
    nodeTestTimers.tick(1);
    assert.equal(
      driven.spawnCount(),
      3,
      "the re-fork lands exactly on the escalated backoff"
    );
  } finally {
    nodeTestTimers.reset();
  }
});

test("the exit log never claims a restart that was not armed", async () => {
  nodeTestTimers.enable(["setTimeout"]);
  const logs: string[] = [];
  try {
    await driveToReadyThenExitWindow({
      onLog: (message) => logs.push(message),
    });

    const unexpected = logs.filter((line) =>
      line.startsWith("db-host exited unexpectedly")
    );
    assert.equal(unexpected.length, 2, "both unexpected exits were logged");
    assert.match(unexpected[0], RESTARTING_IN_RE);
    assert.equal(
      unexpected[1],
      "db-host exited unexpectedly (code: 0); a restart is already in flight"
    );
  } finally {
    nodeTestTimers.reset();
  }
});

test("an unexpected exit reports its blast radius on the monitored path", async () => {
  nodeTestTimers.enable(["setTimeout"]);
  const events: DbHostExitDiagnostics[] = [];
  try {
    const children = [makeFakeChild(), makeFakeChild()];
    let spawnCount = 0;
    const client = new DbHostClient({
      onEmit: () => {},
      onLog: () => {},
      onUnexpectedExit: (event) => events.push(event),
      fork: () => children[Math.min(spawnCount++, children.length - 1)].child,
    });
    const started = client.start({ dataDir: "/tmp/db" });
    children[0].ready();
    await started;

    const first = client.invoke("sessions.count", []);
    const second = client.invoke("sessions.list", []);
    await drainMicrotasks();
    children[0].exit(0);
    await assert.rejects(first, EXITED_RE);
    await assert.rejects(second, EXITED_RE);

    assert.equal(events.length, 1, "one monitored event per unexpected exit");
    assert.deepEqual(events[0], {
      exitCode: 0,
      crashesInWindow: 1,
      backoffMs: 1000,
      rejectedOps: 2,
      restartAlreadyInFlight: false,
    });
  } finally {
    nodeTestTimers.reset();
  }
});

test("the crash-storm log also never claims a restart that was not armed", async () => {
  nodeTestTimers.enable(["setTimeout"]);
  const logs: string[] = [];
  try {
    const driven = await driveToReadyThenExitWindow({
      onLog: (message) => logs.push(message),
    });
    assert.equal(
      driven.replacementForkCount,
      2,
      "the ladder forked a replacement"
    );
    nodeTestTimers.tick(LADDER_SETTLE_MS);
    driven.children[2].ready();
    driven.children[2].exit(0);
    await drainMicrotasks();

    const storm = logs.filter((line) => line.startsWith("db-host crash storm"));
    assert.equal(storm.length, 1, "the third exit took the crash-storm branch");
    assert.match(
      storm[0],
      STORM_ALREADY_IN_FLIGHT_RE,
      "the storm log must not name a backoff this exit never armed"
    );
  } finally {
    nodeTestTimers.reset();
  }
});

test("rejectedOps excludes the restart's own Init handshake", async () => {
  nodeTestTimers.enable(["setTimeout"]);
  const events: DbHostExitDiagnostics[] = [];
  try {
    const children = [makeFakeChild(), makeFakeChild(), makeFakeChild()];
    let spawnCount = 0;
    const client = new DbHostClient({
      onEmit: () => {},
      onLog: () => {},
      onUnexpectedExit: (event) => events.push(event),
      fork: () => children[Math.min(spawnCount++, children.length - 1)].child,
    });
    const started = client.start({ dataDir: "/tmp/db" });
    children[0].ready();
    await started;

    children[0].exit(0);
    nodeTestTimers.tick(LADDER_SETTLE_MS);
    assert.equal(spawnCount, 2, "a replacement was forked");
    children[1].exit(0);
    await drainMicrotasks();

    assert.equal(events.length, 2, "both unexpected exits reported");
    assert.equal(
      events[1].rejectedOps,
      0,
      "a child that died during Init dropped no caller work"
    );
  } finally {
    nodeTestTimers.reset();
  }
});

test("an expected shutdown exit raises no monitored event", async () => {
  nodeTestTimers.enable(["setTimeout"]);
  const events: DbHostExitDiagnostics[] = [];
  try {
    const children = [makeFakeChild(), makeFakeChild()];
    let spawnCount = 0;
    const client = new DbHostClient({
      onEmit: () => {},
      onLog: () => {},
      onUnexpectedExit: (event) => events.push(event),
      fork: () => children[Math.min(spawnCount++, children.length - 1)].child,
    });
    const started = client.start({ dataDir: "/tmp/db" });
    children[0].ready();
    await started;

    client.beginClosing();
    children[0].exit(0);
    await drainMicrotasks();
    assert.deepEqual(events, [], "no monitored event during intentional close");
  } finally {
    nodeTestTimers.reset();
  }
});
