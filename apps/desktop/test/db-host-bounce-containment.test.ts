import assert from "node:assert/strict";
import { test } from "vitest";
import {
  handleBuildStepExit,
  handleElectronExit,
  resolveLauncherExitCode,
} from "../scripts/dev-launch-exit.mjs";
import { DbHostClient } from "../src/main/database/db-host/db-host-client.js";
import {
  DbHostRequestKind,
  DbHostResponseKind,
} from "../src/main/database/db-host/db-host-protocol.js";
import type {
  DbHostChildExitListener,
  DbHostChildListenerArgs,
  DbHostChildMessageListener,
} from "./db-host-fake-child-support.js";
import { nodeTestTimers } from "./support/node-test-fake-timers.js";

const DB_HOST_EXITED_RE = /db-host exited/;

function makeFakeChild() {
  const posted: { kind: string; id?: number }[] = [];
  let exitListener: DbHostChildExitListener | undefined;
  let messageListener: DbHostChildMessageListener | undefined;
  const child = {
    stderr: null,
    on(...args: DbHostChildListenerArgs): unknown {
      if (args[0] === "exit") {
        exitListener = args[1];
      }
      if (args[0] === "message") {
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
    failInit(message: string) {
      const initId = posted.find((m) => m.kind === DbHostRequestKind.Init)?.id;
      messageListener?.({
        kind: DbHostResponseKind.Ready,
        id: initId,
        error: { message },
      });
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

async function waitForPostedInvoke(
  posted: { kind: string }[],
  maxTurns = 50
): Promise<void> {
  for (let turn = 0; turn < maxTurns; turn++) {
    if (posted.some((m) => m.kind === DbHostRequestKind.Invoke)) {
      return;
    }
    await Promise.resolve();
  }
  throw new Error(
    "invoke was never posted to the child within the microtask bound — the replacement never became usable"
  );
}

test("launcher exits cleanly (128 + signal) on a child signal death, never re-raising", () => {
  assert.equal(resolveLauncherExitCode(null, "SIGHUP"), 129);
  assert.equal(resolveLauncherExitCode(null, "SIGTERM"), 143);
  assert.equal(resolveLauncherExitCode(null, "SIGINT"), 130);
  assert.equal(resolveLauncherExitCode(null, "SIGNOTAREALSIGNAL"), 1);
});

test("launcher passes a clean child exit code through unchanged", () => {
  assert.equal(resolveLauncherExitCode(0, null), 0);
  assert.equal(resolveLauncherExitCode(3, null), 3);
  assert.equal(resolveLauncherExitCode(null, null), 0);
});

test("db-host exit mid-backfill schedules a re-fork without crashing the parent", () => {
  nodeTestTimers.enable(["setTimeout"]);
  try {
    const children = [makeFakeChild(), makeFakeChild()];
    let spawnCount = 0;
    const client = new DbHostClient({
      onEmit: () => {},
      onLog: () => {},
      fork: () => children[Math.min(spawnCount++, children.length - 1)].child,
    });
    client.start({ dataDir: "/tmp/db" }).catch(() => undefined);
    assert.equal(spawnCount, 1, "one child forked on start");

    assert.doesNotThrow(() => children[0].exit(0));

    assert.equal(
      spawnCount,
      1,
      "no synchronous re-fork inside the exit handler"
    );
    nodeTestTimers.tick(1000);
    assert.equal(spawnCount, 2, "the supervisor re-forked after the backoff");
  } finally {
    nodeTestTimers.reset();
  }
});

test("a mid-backfill bounce fails the in-flight invoke, then service recovers", async () => {
  nodeTestTimers.enable(["setTimeout"]);
  try {
    const children = [makeFakeChild(), makeFakeChild()];
    let spawnCount = 0;
    const client = new DbHostClient({
      onEmit: () => {},
      onLog: () => {},
      fork: () => children[Math.min(spawnCount++, children.length - 1)].child,
    });

    const started = client.start({ dataDir: "/tmp/db" });
    children[0].ready();
    await started;

    const inFlight = client.invoke("sessions.count", []);
    await Promise.resolve();
    assert.ok(
      children[0].posted.some((m) => m.kind === DbHostRequestKind.Invoke),
      "the invoke was posted to the child before the bounce"
    );
    children[0].exit(0);
    await assert.rejects(
      inFlight,
      DB_HOST_EXITED_RE,
      "the in-flight invoke rejects on the bounce"
    );

    nodeTestTimers.tick(1000);
    assert.equal(spawnCount, 2, "the supervisor re-forked after the backoff");
    children[1].ready();

    const recovered = client.invoke("sessions.count", []);
    await waitForPostedInvoke(children[1].posted);
    children[1].resolveLastInvoke(7);
    assert.equal(await recovered, 7, "a post-bounce invoke resolves");
  } finally {
    nodeTestTimers.reset();
  }
});

test("close() during the restart backoff cancels the pending re-fork", async () => {
  const armedTimers: ReturnType<typeof setTimeout>[] = [];
  const clearedTimers: Parameters<typeof clearTimeout>[0][] = [];
  const realSetTimeout: typeof setTimeout = globalThis.setTimeout;
  const realClearTimeout: typeof clearTimeout = globalThis.clearTimeout;
  globalThis.setTimeout = ((...args: Parameters<typeof setTimeout>) => {
    const handle = realSetTimeout(...args);
    armedTimers.push(handle);
    return handle;
  }) as typeof setTimeout;
  globalThis.clearTimeout = ((...args: Parameters<typeof clearTimeout>) => {
    const [handle] = args;
    if (handle !== undefined) {
      clearedTimers.push(handle);
    }
    realClearTimeout(...args);
  }) as typeof clearTimeout;
  try {
    const children = [makeFakeChild(), makeFakeChild()];
    let spawnCount = 0;
    const client = new DbHostClient({
      onEmit: () => {},
      onLog: () => {},
      fork: () => children[Math.min(spawnCount++, children.length - 1)].child,
    });
    client.start({ dataDir: "/tmp/db" }).catch(() => undefined);
    assert.equal(spawnCount, 1);

    children[0].exit(0);
    assert.equal(spawnCount, 1);
    assert.equal(armedTimers.length, 1, "the restart backoff timer is armed");
    const restartTimer = armedTimers[0];

    await client.close();
    assert.ok(
      clearedTimers.includes(restartTimer),
      "close() cancels the pending restart timer"
    );
    await assert.rejects(client.invoke("sessions.count", []));
    assert.equal(spawnCount, 1, "no re-fork after close cancelled the restart");
  } finally {
    globalThis.setTimeout = realSetTimeout;
    globalThis.clearTimeout = realClearTimeout;
  }
});

test("native crash signals map to 128 + their real number, not a generic 1", () => {
  assert.equal(resolveLauncherExitCode(null, "SIGTRAP"), 133);
  assert.equal(resolveLauncherExitCode(null, "SIGSEGV"), 139);
  assert.equal(resolveLauncherExitCode(null, "SIGABRT"), 134);
});

test("handleElectronExit runs cleanup then exits with the conventional status", async () => {
  const calls: string[] = [];
  let exitStatus: number | undefined;
  await handleElectronExit(null, "SIGHUP", {
    cleanup: () => {
      calls.push("cleanup");
    },
    exit: (status) => {
      calls.push("exit");
      exitStatus = status;
    },
  });
  assert.deepEqual(calls, ["cleanup", "exit"]);
  assert.equal(exitStatus, 129);
});

test("handleElectronExit passes a clean child code through after cleanup", async () => {
  let exitStatus: number | undefined;
  await handleElectronExit(0, null, {
    cleanup: () => Promise.resolve(),
    exit: (status) => {
      exitStatus = status;
    },
  });
  assert.equal(exitStatus, 0);
});

test("handleBuildStepExit resolves on a clean exit and exits on signal/non-zero", () => {
  let resolved = false;
  let exited: number | undefined;
  handleBuildStepExit(0, null, {
    exit: (status) => {
      exited = status;
    },
    resolve: () => {
      resolved = true;
    },
  });
  assert.equal(resolved, true);
  assert.equal(exited, undefined);

  resolved = false;
  handleBuildStepExit(null, "SIGSEGV", {
    exit: (status) => {
      exited = status;
    },
    resolve: () => {
      resolved = true;
    },
  });
  assert.equal(resolved, false);
  assert.equal(exited, 139);

  resolved = false;
  exited = undefined;
  handleBuildStepExit(2, null, {
    exit: (status) => {
      exited = status;
    },
    resolve: () => {
      resolved = true;
    },
  });
  assert.equal(resolved, false);
  assert.equal(exited, 2);
});

test("close() while a restart spawn is in flight does not re-arm a timer", () => {
  nodeTestTimers.enable(["setTimeout"]);
  try {
    const children = [makeFakeChild(), makeFakeChild()];
    let spawnCount = 0;
    const client = new DbHostClient({
      onEmit: () => {},
      onLog: () => {},
      fork: () => children[Math.min(spawnCount++, children.length - 1)].child,
    });
    client.start({ dataDir: "/tmp/db" }).catch(() => undefined);
    assert.equal(spawnCount, 1);

    children[0].exit(0);
    nodeTestTimers.tick(1000);
    assert.equal(spawnCount, 2, "the supervisor re-forked after the backoff");

    client.close().catch(() => undefined);
    children[1].failInit("init rejected during shutdown");

    nodeTestTimers.tick(60_000);
    assert.equal(
      spawnCount,
      2,
      "no re-fork armed after close() during an in-flight restart spawn"
    );
  } finally {
    nodeTestTimers.reset();
  }
});

test("close() settles a ready promise an invoke is queued behind (no hang)", async () => {
  const armedTimers: ReturnType<typeof setTimeout>[] = [];
  const realSetTimeout: typeof setTimeout = globalThis.setTimeout;
  globalThis.setTimeout = ((...args: Parameters<typeof setTimeout>) => {
    const handle = realSetTimeout(...args);
    armedTimers.push(handle);
    return handle;
  }) as typeof setTimeout;
  try {
    const children = [makeFakeChild(), makeFakeChild()];
    let spawnCount = 0;
    const client = new DbHostClient({
      onEmit: () => {},
      onLog: () => {},
      fork: () => children[Math.min(spawnCount++, children.length - 1)].child,
    });
    client.start({ dataDir: "/tmp/db" }).catch(() => undefined);

    children[0].exit(0);
    assert.equal(armedTimers.length, 1, "restart backoff timer armed");
    const invokePromise = client.invoke("sessions.count", []);

    await client.close();
    await assert.rejects(
      invokePromise,
      "the queued invoke settles (rejects) instead of hanging"
    );
  } finally {
    globalThis.setTimeout = realSetTimeout;
  }
});
