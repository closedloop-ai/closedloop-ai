import assert from "node:assert/strict";
import { test } from "vitest";
import { resolveIngestStoreProvider } from "../src/main/dashboard/ingest-store-provider.js";
import { createDbHostAgentDatabase } from "../src/main/database/db-host/db-host-agent-database.js";
import { DbHostClient } from "../src/main/database/db-host/db-host-client.js";
import {
  DbHostRequestKind,
  DbHostResponseKind,
} from "../src/main/database/db-host/db-host-protocol.js";
import { DB_HOST_STORE_OP_PREFIX } from "../src/main/database/db-host/db-host-store-op-registry.js";
import { INGEST_BATCH_RESUME_CURSOR_WRITE_OP } from "../src/main/database/ingest-batch-resume-cursor-store.js";
import type {
  DbHostChildExitListener,
  DbHostChildListenerArgs,
  DbHostChildMessageListener,
} from "./db-host-fake-child-support.js";

const CLOSING_REJECTION = /closing/;
const CLOSED_REJECTION = /db-host is closed/;
const NOT_RUNNING_REJECTION = /db-host is not running/;
const CURSOR_FLUSH_OP = `${DB_HOST_STORE_OP_PREFIX}${INGEST_BATCH_RESUME_CURSOR_WRITE_OP}`;

type PostedRequest = { kind: string; id?: number; op?: string };

function makeFakeChild() {
  const posted: PostedRequest[] = [];
  let exitListener: DbHostChildExitListener | undefined;
  let messageListener: DbHostChildMessageListener | undefined;
  let killed = false;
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
    postMessage(message: PostedRequest) {
      posted.push(message);
    },
    kill() {
      killed = true;
    },
  };
  return {
    child,
    posted,
    isKilled: () => killed,
    exit(code: number | null) {
      exitListener?.(code);
    },
    ready() {
      const initId = posted.find((m) => m.kind === DbHostRequestKind.Init)?.id;
      messageListener?.({ kind: DbHostResponseKind.Ready, id: initId });
    },
    resolveInvoke(id: number, value: unknown) {
      messageListener?.({
        kind: DbHostResponseKind.Result,
        id,
        ok: true,
        value,
      });
    },
    completeClose() {
      const closeId = posted.find(
        (m) => m.kind === DbHostRequestKind.Close
      )?.id;
      if (closeId !== undefined) {
        messageListener?.({
          kind: DbHostResponseKind.Result,
          id: closeId,
          ok: true,
        });
      }
    },
  };
}

async function waitForPosted(
  posted: PostedRequest[],
  kind: string,
  maxTurns = 50
): Promise<void> {
  for (let turn = 0; turn < maxTurns; turn++) {
    if (posted.some((m) => m.kind === kind)) {
      return;
    }
    await Promise.resolve();
  }
  throw new Error(
    `request "${kind}" was never posted within the microtask bound`
  );
}

function lastInvokeId(posted: PostedRequest[]): number {
  const id = posted
    .filter((m) => m.kind === DbHostRequestKind.Invoke)
    .at(-1)?.id;
  if (id === undefined) {
    throw new Error("no Invoke was posted to the child");
  }
  return id;
}

type FakeTimerHandle = { fn: () => void; ms: number };

function makeFakeTimer() {
  const pending = new Set<FakeTimerHandle>();
  let cleared = false;
  const setTimeoutFn = ((fn: () => void, ms?: number) => {
    const handle: FakeTimerHandle = { fn, ms: ms ?? 0 };
    pending.add(handle);
    return handle as unknown as ReturnType<typeof setTimeout>;
  }) as unknown as typeof setTimeout;
  const clearTimeoutFn = ((handle?: unknown) => {
    cleared = true;
    if (handle) {
      pending.delete(handle as FakeTimerHandle);
    }
  }) as unknown as typeof clearTimeout;
  return {
    setTimeoutFn,
    clearTimeoutFn,
    isArmed: () => pending.size > 0,
    armedCount: () => pending.size,
    wasCleared: () => cleared,
    fire() {
      const handles = [...pending];
      pending.clear();
      for (const handle of handles) {
        handle.fn();
      }
    },
  };
}

async function startReadyClient(
  timer: ReturnType<typeof makeFakeTimer>,
  onLog: (message: string) => void = () => {}
) {
  const fake = makeFakeChild();
  const client = new DbHostClient({
    onEmit: () => {},
    onLog,
    fork: () => fake.child,
    setTimeoutFn: timer.setTimeoutFn,
    clearTimeoutFn: timer.clearTimeoutFn,
  });
  const started = client.start({ dataDir: "/tmp/db" });
  fake.ready();
  await started;
  return { client, fake };
}

test("close() drains the in-flight write, then Close + kill — not killed mid-write", async () => {
  const timer = makeFakeTimer();
  const { client, fake } = await startReadyClient(timer);

  const write = client.invoke("prisma.write", []);
  await Promise.resolve();
  const writeId = lastInvokeId(fake.posted);

  const closing = client.close();
  await Promise.resolve();
  assert.equal(
    fake.isKilled(),
    false,
    "child not killed while a write is still in flight"
  );
  assert.ok(
    !fake.posted.some((m) => m.kind === DbHostRequestKind.Close),
    "Close is not sent until the in-flight write settles"
  );

  fake.resolveInvoke(writeId, undefined);
  assert.equal(await write, undefined, "the in-flight write resolved cleanly");
  await waitForPosted(fake.posted, DbHostRequestKind.Close);
  fake.completeClose();
  await closing;

  assert.ok(
    fake.posted.some((m) => m.kind === DbHostRequestKind.Close),
    "Close was sent after the drain"
  );
  assert.equal(
    fake.isKilled(),
    true,
    "child killed only after the clean drain"
  );
  assert.equal(timer.wasCleared(), true, "the drain timer was cleared");
});

test("close() is bounded: a wedged write cannot hold shutdown past the budget", async () => {
  const logs: string[] = [];
  const timer = makeFakeTimer();
  const { client, fake } = await startReadyClient(timer, (m) => logs.push(m));

  const wedged = client.invoke("prisma.write", []);
  wedged.catch(() => undefined);
  await Promise.resolve();

  const closing = client.close();
  await Promise.resolve();
  assert.equal(timer.isArmed(), true, "the bounded drain budget is armed");
  assert.equal(
    fake.isKilled(),
    false,
    "not yet killed — the drain budget is still counting down"
  );

  timer.fire();
  await waitForPosted(fake.posted, DbHostRequestKind.Close);
  fake.completeClose();
  await closing;

  assert.equal(fake.isKilled(), true, "child killed after the drain budget");
  assert.ok(
    logs.some((m) => m.includes("drain hit its") && m.includes("budget")),
    "the drain-budget log names the bounded proceed-to-close path"
  );
});

test("a db-host exit during close()'s drain is not relabeled unexpected / restarted", async () => {
  const logs: string[] = [];
  let spawnCount = 0;
  const first = makeFakeChild();
  const timer = makeFakeTimer();
  const client = new DbHostClient({
    onEmit: () => {},
    onLog: (m) => logs.push(m),
    fork: () => {
      spawnCount++;
      return first.child;
    },
    setTimeoutFn: timer.setTimeoutFn,
    clearTimeoutFn: timer.clearTimeoutFn,
  });
  const started = client.start({ dataDir: "/tmp/db" });
  first.ready();
  await started;
  assert.equal(spawnCount, 1);

  const write = client.invoke("prisma.write", []);
  write.catch(() => undefined);
  await Promise.resolve();
  const closing = client.close();
  await Promise.resolve();

  first.exit(1);
  await closing;

  assert.equal(
    spawnCount,
    1,
    "no restart re-fork was scheduled during shutdown"
  );
  assert.ok(
    !logs.some((m) => m.includes("exited unexpectedly")),
    "an intentional-shutdown exit is not relabeled unexpected"
  );
  assert.ok(
    !logs.some((m) => m.includes("restarting in")),
    "no mid-shutdown restart was announced"
  );
});

test("an invoke queued on `ready` when close() runs is drained and never posts into the closing child", async () => {
  const children = [makeFakeChild(), makeFakeChild()];
  let spawnCount = 0;
  const timer = makeFakeTimer();
  const client = new DbHostClient({
    onEmit: () => {},
    onLog: () => {},
    fork: () => children[spawnCount++]?.child ?? children[0].child,
    setTimeoutFn: timer.setTimeoutFn,
    clearTimeoutFn: timer.clearTimeoutFn,
  });
  const started = client.start({ dataDir: "/tmp/db" });
  children[0].ready();
  await started;

  children[0].exit(11);
  await Promise.resolve();

  const invokeCountBefore = children[1].posted.length;
  const queued = client.invoke("prisma.write", []);
  queued.catch(() => undefined);
  await Promise.resolve();

  const closing = client.close();
  await assert.rejects(queued, CLOSING_REJECTION);
  await closing;
  assert.equal(
    children[1].posted.filter((m) => m.kind === DbHostRequestKind.Invoke)
      .length,
    invokeCountBefore,
    "no Invoke was posted into a child during shutdown"
  );
  assert.equal(
    client.pendingRequestCount,
    0,
    "no correlated request was left parked"
  );
});

test("close() is bounded on the Close ack too: a wedged child is killed on the ack budget", async () => {
  const logs: string[] = [];
  const timer = makeFakeTimer();
  const { client, fake } = await startReadyClient(timer, (m) => logs.push(m));

  const closing = client.close();
  await waitForPosted(fake.posted, DbHostRequestKind.Close);
  assert.equal(
    fake.isKilled(),
    false,
    "not killed while the Close-ack budget is still counting down"
  );
  assert.equal(timer.isArmed(), true, "the Close-ack budget is armed");

  timer.fire();
  await closing;

  assert.equal(
    fake.isKilled(),
    true,
    "child killed after the Close-ack budget even though it never replied"
  );
  assert.ok(
    logs.some(
      (m) =>
        m.includes("Close acknowledgement not received") &&
        m.includes("killing")
    ),
    "the Close-ack-timeout log names the kill-anyway path"
  );
  assert.equal(
    client.pendingRequestCount,
    0,
    "the parked Close entry was dropped"
  );
});

test("beginClosing() while a restart backoff is pending aborts the re-fork (timer not yet fired)", async () => {
  const children = [makeFakeChild(), makeFakeChild()];
  let spawnCount = 0;
  const timer = makeFakeTimer();
  const client = new DbHostClient({
    onEmit: () => {},
    onLog: () => {},
    fork: () => children[spawnCount++]?.child ?? children[0].child,
    setTimeoutFn: timer.setTimeoutFn,
    clearTimeoutFn: timer.clearTimeoutFn,
  });
  const started = client.start({ dataDir: "/tmp/db" });
  children[0].ready();
  await started;
  assert.equal(spawnCount, 1);

  children[0].exit(11);
  await Promise.resolve();
  assert.equal(timer.isArmed(), true, "the restart-backoff timer is armed");

  client.beginClosing();
  assert.equal(
    timer.isArmed(),
    false,
    "beginClosing() cancels the armed restart timer"
  );

  timer.fire();
  await Promise.resolve();
  assert.equal(
    spawnCount,
    1,
    "no re-fork after beginClosing() cancelled the restart"
  );
});

test("a restart spawn that RESOLVES after beginClosing() kills the just-forked child", async () => {
  const children = [makeFakeChild(), makeFakeChild()];
  let spawnCount = 0;
  const timer = makeFakeTimer();
  const client = new DbHostClient({
    onEmit: () => {},
    onLog: () => {},
    fork: () => children[spawnCount++]?.child ?? children[0].child,
    setTimeoutFn: timer.setTimeoutFn,
    clearTimeoutFn: timer.clearTimeoutFn,
  });
  const started = client.start({ dataDir: "/tmp/db" });
  children[0].ready();
  await started;

  children[0].exit(11);
  await Promise.resolve();
  timer.fire();
  await Promise.resolve();
  assert.equal(spawnCount, 2, "attempt() forked the replacement child");
  assert.equal(
    children[1].isKilled(),
    false,
    "replacement child alive while its Init is pending"
  );

  client.beginClosing();
  children[1].ready();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(
    children[1].isKilled(),
    true,
    "a spawn resolving during shutdown tears the just-forked child down"
  );
});

test("beginClosing() before an exit suppresses the unexpected-relabel and restart", async () => {
  const logs: string[] = [];
  let spawnCount = 0;
  const first = makeFakeChild();
  const timer = makeFakeTimer();
  const client = new DbHostClient({
    onEmit: () => {},
    onLog: (m) => logs.push(m),
    fork: () => {
      spawnCount++;
      return first.child;
    },
    setTimeoutFn: timer.setTimeoutFn,
    clearTimeoutFn: timer.clearTimeoutFn,
  });
  const started = client.start({ dataDir: "/tmp/db" });
  first.ready();
  await started;

  client.beginClosing();
  first.exit(11);

  assert.equal(spawnCount, 1, "beginClosing() suppresses the restart re-fork");
  assert.ok(
    !logs.some((m) => m.includes("exited unexpectedly")),
    "beginClosing() suppresses the unexpected relabel"
  );
});

test("ISS-9839: `closing` admits a terminal flush and still refuses an ordinary op — `closed` refuses both", async () => {
  const timer = makeFakeTimer();
  const { client, fake } = await startReadyClient(timer);

  client.beginClosing();

  const ordinary = client.invoke("prisma.write", []);
  const ordinaryRefused = assert.rejects(ordinary, CLOSING_REJECTION);
  const terminal = client.invoke(CURSOR_FLUSH_OP, []);
  fake.resolveInvoke(await waitForInvokeOp(fake.posted, CURSOR_FLUSH_OP), null);
  assert.equal(
    await terminal,
    null,
    "the terminal flush committed in the child"
  );
  assert.deepEqual(
    invokeOps(fake.posted),
    [CURSOR_FLUSH_OP],
    "the ordinary op never reached the child"
  );
  await ordinaryRefused;

  const closing = client.close();
  await waitForPosted(fake.posted, DbHostRequestKind.Close);
  fake.completeClose();
  await closing;
  await assert.rejects(
    client.invoke(CURSOR_FLUSH_OP, []),
    CLOSED_REJECTION,
    "a terminal flush is not a licence to write into a CLOSED client"
  );
});

test("ISS-9914: a terminal flush issued inside the window is drained before Close — never killed mid-write", async () => {
  const timer = makeFakeTimer();
  const { client, fake } = await startReadyClient(timer);
  client.beginClosing();
  const terminal = client.invoke(CURSOR_FLUSH_OP, []);
  const terminalId = await waitForInvokeOp(fake.posted, CURSOR_FLUSH_OP);

  const closing = client.close();
  await Promise.resolve();
  assert.equal(
    fake.isKilled(),
    false,
    "child not killed while the terminal flush is in flight"
  );
  assert.ok(
    !fake.posted.some((m) => m.kind === DbHostRequestKind.Close),
    "Close is not sent until the terminal flush settles"
  );

  fake.resolveInvoke(terminalId, null);
  assert.equal(await terminal, null, "the terminal flush landed");
  await waitForPosted(fake.posted, DbHostRequestKind.Close);
  fake.completeClose();
  await closing;
  assert.equal(
    fake.isKilled(),
    true,
    "child killed only after the flush landed"
  );
});

test("ISS-9914: a terminal flush cannot outlive the host — a child already gone refuses it and nothing re-forks", async () => {
  let spawnCount = 0;
  const fake = makeFakeChild();
  const timer = makeFakeTimer();
  const client = new DbHostClient({
    onEmit: () => {},
    onLog: () => {},
    fork: () => {
      spawnCount++;
      return fake.child;
    },
    setTimeoutFn: timer.setTimeoutFn,
    clearTimeoutFn: timer.clearTimeoutFn,
  });
  const started = client.start({ dataDir: "/tmp/db" });
  fake.ready();
  await started;

  client.beginClosing();
  fake.exit(0);

  await assert.rejects(
    client.invoke(CURSOR_FLUSH_OP, []),
    NOT_RUNNING_REJECTION
  );
  assert.deepEqual(
    invokeOps(fake.posted),
    [],
    "nothing was posted into the dead child"
  );
  assert.equal(spawnCount, 1, "admitting the flush did not re-fork the host");
});

test("ISS-9914: the teardown's ingest-store flush crosses a closing client through the real proxy — an ordinary proxied op does not", async () => {
  const timer = makeFakeTimer();
  const { client, fake } = await startReadyClient(timer);
  const agentDatabase = createDbHostAgentDatabase(client);
  const logs: string[] = [];
  const hydrating = resolveIngestStoreProvider({
    database: agentDatabase,
    log: (message) => {
      logs.push(message);
    },
  });
  fake.resolveInvoke(
    await waitForInvokeOp(fake.posted, "collectorIngestStores.loadAll"),
    []
  );
  const quarantine = (await hydrating).parseQuarantine("claude");

  client.beginClosing();

  const ordinary = agentDatabase.sessions.count();
  const ordinaryRefused = assert.rejects(ordinary, CLOSING_REJECTION);
  const saved = quarantine.save({
    version: 1,
    entries: { "/poison.jsonl": { attempts: 3 } },
  });
  fake.resolveInvoke(
    await waitForInvokeOp(fake.posted, "collectorIngestStores.save"),
    null
  );
  assert.equal(await saved, true, "the quarantine flush was accepted");
  assert.deepEqual(
    logs,
    [],
    "no `write failed` line on the monitored collector channel"
  );
  assert.equal(
    invokeOps(fake.posted).includes("sessions.count"),
    false,
    "the ordinary op never reached the child"
  );
  await ordinaryRefused;
});

function invokeOps(posted: PostedRequest[]): (string | undefined)[] {
  return posted
    .filter((m) => m.kind === DbHostRequestKind.Invoke)
    .map((m) => m.op);
}

async function waitForInvokeOp(
  posted: PostedRequest[],
  op: string,
  maxTurns = 50
): Promise<number> {
  for (let turn = 0; turn < maxTurns; turn++) {
    const id = posted.find(
      (m) => m.kind === DbHostRequestKind.Invoke && m.op === op
    )?.id;
    if (id !== undefined) {
      return id;
    }
    await Promise.resolve();
  }
  throw new Error(
    `no Invoke for "${op}" was posted within the microtask bound`
  );
}
