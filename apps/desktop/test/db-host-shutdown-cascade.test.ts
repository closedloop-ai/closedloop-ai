import assert from "node:assert/strict";
import type { IpcMainInvokeEvent } from "electron";
import { test } from "vitest";
import { createDbIpcHandlerWrappers } from "../src/main/dashboard/agent-dashboard-ipc-handler-wrappers.js";
import {
  instrumentIpcPerf,
  ipcSessionCount,
} from "../src/main/dashboard/agent-dashboard-ipc-perf.js";
import type { AgentDashboardDesignSystemRuntimeOptions } from "../src/main/dashboard/agent-dashboard-runtime-options.js";
import { DbHostClient } from "../src/main/database/db-host/db-host-client.js";
import {
  DbHostRequestKind,
  DbHostResponseKind,
} from "../src/main/database/db-host/db-host-protocol.js";
import type { DbHostAgentDatabase } from "../src/main/database/sqlite.js";
import { runShutdownSequence } from "../src/main/lifecycle/shutdown.js";
import {
  DesktopIpcOperation,
  type DesktopIpcPerfEventInput,
} from "../src/main/telemetry/app-otel-runtime-ipc.js";
import {
  DB_HOST_SHUTTING_DOWN_STATUS,
  isDbHostShuttingDownResult,
} from "../src/shared/db-host-shutdown-contract.js";
import {
  DbHostShutdownError,
  DbHostShutdownReason,
  isDbHostShutdownError,
  isGracefulDbHostExitCode,
} from "../src/shared/db-host-shutdown-error.js";
import type {
  DbHostChildExitListener,
  DbHostChildListenerArgs,
  DbHostChildMessageListener,
} from "./db-host-fake-child-support.js";

const CLEAN_MARKER = "shutdown sequence end: clean";
const CRASH_EXIT_CODE = 11;
const SQLITE_BUSY_PATTERN = /SQLITE_BUSY/;

type PostedRequest = { kind: string; id?: number };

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
  };
}

type FakeTimerHandle = { fn: () => void; ms: number };

function makeFakeTimer() {
  const pending = new Set<FakeTimerHandle>();
  const setTimeoutFn = ((fn: () => void, ms?: number) => {
    const handle: FakeTimerHandle = { fn, ms: ms ?? 0 };
    pending.add(handle);
    return handle as unknown as ReturnType<typeof setTimeout>;
  }) as unknown as typeof setTimeout;
  const clearTimeoutFn = ((handle?: unknown) => {
    if (handle) {
      pending.delete(handle as FakeTimerHandle);
    }
  }) as unknown as typeof clearTimeout;
  return {
    setTimeoutFn,
    clearTimeoutFn,
    armedCount: () => pending.size,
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
  const children: ReturnType<typeof makeFakeChild>[] = [];
  const client = new DbHostClient({
    onEmit: () => {},
    onLog,
    fork: () => {
      const next = makeFakeChild();
      children.push(next);
      return next.child;
    },
    setTimeoutFn: timer.setTimeoutFn,
    clearTimeoutFn: timer.clearTimeoutFn,
  });
  const started = client.start({ dataDir: "/tmp/db" });
  children[0].ready();
  await started;
  return { client, children, forkCount: () => children.length };
}

async function flush(turns = 20): Promise<void> {
  for (let turn = 0; turn < turns; turn++) {
    await Promise.resolve();
  }
}

function settle(work: Promise<unknown>) {
  const record: {
    status: "pending" | "resolved" | "rejected";
    value: unknown;
  } = { status: "pending", value: undefined };
  work.then(
    (value) => {
      record.status = "resolved";
      record.value = value;
    },
    (error: unknown) => {
      record.status = "rejected";
      record.value = error;
    }
  );
  return record;
}

function fakeRuntimeOptions(): AgentDashboardDesignSystemRuntimeOptions {
  return {
    getWindow: () => null,
    isTrustedSender: () => true,
    onTerminalFailure: () => {},
    setAgentMonitorRuntimeStatus: () => {},
  } as AgentDashboardDesignSystemRuntimeOptions;
}

function trustedEvent(): IpcMainInvokeEvent {
  return { sender: {} } as unknown as IpcMainInvokeEvent;
}

test("the classifier accepts a graceful shutdown failure and refuses a crash", () => {
  assert.equal(isGracefulDbHostExitCode(0), true, "code 0 is graceful");
  assert.equal(
    isGracefulDbHostExitCode(null),
    true,
    "an unreported code during teardown degrades to the benign path"
  );
  assert.equal(
    isGracefulDbHostExitCode(CRASH_EXIT_CODE),
    false,
    "a crash-signal exit code is never graceful"
  );

  assert.equal(
    isDbHostShutdownError(
      new DbHostShutdownError(DbHostShutdownReason.Exited, "db-host exited")
    ),
    true,
    "the typed error classifies"
  );
  const rebuilt = new Error("db-host is closed (op: sessions.count)");
  rebuilt.name = "DbHostShutdownError";
  assert.equal(
    isDbHostShutdownError(rebuilt),
    true,
    "a prototype-less error still classifies by name"
  );
  assert.equal(
    isDbHostShutdownError(new Error("db-host exited (code: 0)")),
    false,
    "an untyped exited-message is NOT assumed benign: an unexpected code-0 exit " +
      "would otherwise be quietly reclassified while the client re-forks"
  );
  assert.equal(
    isDbHostShutdownError(new Error("db-host is closed (op: sessions.count)")),
    true,
    "the closed-client rejection classifies"
  );
  assert.equal(
    isDbHostShutdownError(new Error("db-host is closing (op: sessions.count)")),
    true,
    "the closing-client rejection classifies"
  );

  assert.equal(
    isDbHostShutdownError(
      new DbHostShutdownError(
        DbHostShutdownReason.Exited,
        `db-host exited (code: ${CRASH_EXIT_CODE})`
      )
    ),
    true,
    "the class, not the code in the message, is what the predicate reads"
  );
  assert.equal(
    isDbHostShutdownError(new Error("SQLITE_BUSY: database is locked")),
    false,
    "an unrelated failure is not classified"
  );
  assert.equal(
    isDbHostShutdownError("db-host exited (code: 0)"),
    false,
    "a non-Error value is not classified"
  );
});

test("a graceful exit inside the shutdown window: classifiable, no log, no restart", async () => {
  const logs: string[] = [];
  const timer = makeFakeTimer();
  const { client, children, forkCount } = await startReadyClient(timer, (m) =>
    logs.push(m)
  );

  const pending = settle(client.invoke("sessions.count", []));
  await flush();

  client.beginClosing();
  children[0].exit(0);
  await flush();

  assert.equal(pending.status, "rejected", "the pending read still settles");
  assert.ok(
    pending.value instanceof DbHostShutdownError,
    `handleExit must mint the typed error; got ${String(pending.value)}`
  );
  assert.equal(
    (pending.value as DbHostShutdownError).reason,
    DbHostShutdownReason.Exited,
    "and it names the graceful-exit reason"
  );
  assert.equal(
    isDbHostShutdownError(pending.value),
    true,
    "the rejection is classifiable as a shutdown, so consumers can stay quiet"
  );
  assert.equal(
    (pending.value as Error).message,
    "db-host exited (code: 0)",
    "the message is unchanged, so an older consumer still classifies it"
  );
  assert.deepEqual(logs, [], "a graceful teardown exit logs nothing");
  timer.fire();
  await flush();
  assert.equal(forkCount(), 1, "no restart was scheduled mid-shutdown");
});

test("a read issued against a closing/closed client rejects with the typed error", async () => {
  const timer = makeFakeTimer();
  const { client, children } = await startReadyClient(timer);

  client.beginClosing();
  const closing = settle(client.invoke("sessions.count", []));
  await flush();
  assert.equal(closing.status, "rejected");
  assert.ok(
    closing.value instanceof DbHostShutdownError,
    `the closing rejection must be typed; got ${String(closing.value)}`
  );
  assert.equal(
    (closing.value as DbHostShutdownError).reason,
    DbHostShutdownReason.Closing
  );

  const closed = client.close();
  children[0].exit(0);
  timer.fire();
  await closed;
  const afterClose = settle(client.invoke("sessions.count", []));
  await flush();
  assert.equal(afterClose.status, "rejected");
  assert.ok(
    afterClose.value instanceof DbHostShutdownError,
    `the closed rejection must be typed; got ${String(afterClose.value)}`
  );
  assert.equal(
    (afterClose.value as DbHostShutdownError).reason,
    DbHostShutdownReason.Closed
  );
  assert.equal(
    (afterClose.value as Error).message,
    "db-host is closed (op: sessions.count)",
    "the message is unchanged for an older consumer"
  );
});

test("an unexpected non-zero exit still logs AND still restarts", async () => {
  const logs: string[] = [];
  const timer = makeFakeTimer();
  const { client, children, forkCount } = await startReadyClient(timer, (m) =>
    logs.push(m)
  );

  const pending = settle(client.invoke("sessions.count", []));
  await flush();

  children[0].exit(CRASH_EXIT_CODE);
  await flush();

  assert.equal(pending.status, "rejected", "the pending read rejects");
  assert.equal(
    isDbHostShutdownError(pending.value),
    false,
    "a crash is NOT classified benign — consumers must still report it"
  );
  assert.ok(
    logs.some((line) => line.includes("exited unexpectedly")),
    `the crash is still logged loudly; saw ${JSON.stringify(logs)}`
  );
  timer.fire();
  await flush();
  assert.equal(forkCount(), 2, "the crashed child was restarted");
});

test("a non-zero exit during shutdown is still not treated as benign", async () => {
  const timer = makeFakeTimer();
  const { client, children } = await startReadyClient(timer);

  const pending = settle(client.invoke("sessions.count", []));
  await flush();

  client.beginClosing();
  children[0].exit(CRASH_EXIT_CODE);
  await flush();

  assert.equal(pending.status, "rejected");
  assert.equal(
    isDbHostShutdownError(pending.value),
    false,
    "the app was quitting, but the child still died to a signal — say so"
  );
});

test("withDb resolves the shutdown sentinel instead of rejecting", async () => {
  const { withDb } = createDbIpcHandlerWrappers({
    getAgentDatabase: () => Promise.resolve({} as DbHostAgentDatabase),
    options: fakeRuntimeOptions(),
  });
  const handler = withDb(() =>
    Promise.reject(
      new DbHostShutdownError(
        DbHostShutdownReason.Exited,
        "db-host exited (code: 0)"
      )
    )
  );

  const result = await handler(trustedEvent());

  assert.equal(
    isDbHostShuttingDownResult(result),
    true,
    "the handler resolved the sentinel — ipcMain prints no handler error"
  );
  assert.deepEqual(
    result,
    { status: DB_HOST_SHUTTING_DOWN_STATUS },
    "the sentinel carries no payload a caller could render as a real value"
  );
});

test("withDb still rejects a genuine query failure", async () => {
  const { withDb } = createDbIpcHandlerWrappers({
    getAgentDatabase: () => Promise.resolve({} as DbHostAgentDatabase),
    options: fakeRuntimeOptions(),
  });
  const handler = withDb(() =>
    Promise.reject(new Error("SQLITE_BUSY: database is locked"))
  );

  await assert.rejects(
    () => handler(trustedEvent()),
    SQLITE_BUSY_PATTERN,
    "a real failure must still surface as a handler error"
  );
});

test("an in-flight usage read racing the exit throws nothing after 'clean'", async () => {
  const logs: string[] = [];
  const timer = makeFakeTimer();
  const { client, children } = await startReadyClient(timer, (m) =>
    logs.push(`[agent-sqlite] ${m}`)
  );

  const agentDatabase = {
    sessions: {
      count: () => client.invoke("sessions.count", []),
    },
  } as unknown as DbHostAgentDatabase;
  const { withDb } = createDbIpcHandlerWrappers({
    getAgentDatabase: () => Promise.resolve(agentDatabase),
    options: fakeRuntimeOptions(),
  });
  const usageHandler = withDb(
    instrumentIpcPerf(
      DesktopIpcOperation.Usage,
      (input: DesktopIpcPerfEventInput) =>
        logs.push(`[perf] ${input.operation}`),
      () => client.invoke("sessions.usage", []),
      {
        random: () => 0,
        onSessionCountError: (error: unknown) =>
          logs.push(
            `[agent-dashboard] ipc perf session_count query failed: ${
              error instanceof Error ? error.message : String(error)
            }`
          ),
      }
    )
  );

  const usage = settle(usageHandler(trustedEvent()));
  await flush();

  client.beginClosing();
  const sequence = await runShutdownSequence(
    {
      updateCheckTimer: null,
      clearUpdateCheckTimer: () => {},
      observability: { shutdown: () => Promise.resolve() },
      cloudRegistration: {
        stop: () => {},
      },
      agentMonitor: {
        stop: () => {},
      },
      server: { stop: () => Promise.resolve() },
      desktopWindow: {
        dispose: () => {},
      },
      tray: {
        dispose: () => {},
      },
      log: (message: string) => logs.push(`[shutdown] ${message}`),
    },
    { setTimeoutFn: timer.setTimeoutFn }
  );

  assert.equal(sequence, "clean", "the sequence reports a clean shutdown");
  const cleanIndex = logs.findIndex((line) => line.includes(CLEAN_MARKER));
  assert.ok(cleanIndex >= 0, "the clean marker was logged");

  children[0].exit(0);
  await flush();

  assert.equal(
    usage.status,
    "resolved",
    "the racing usage read RESOLVED; a rejection is what Electron printed as " +
      "\"Error occurred in handler for 'desktop:shared-agent-sessions:usage'\""
  );
  assert.equal(
    isDbHostShuttingDownResult(usage.value),
    true,
    "and it resolved to the sentinel, not to fabricated usage data"
  );
  const afterClean = logs.slice(cleanIndex + 1);
  assert.deepEqual(
    afterClean.filter(
      (line) => line.includes("failed") || line.includes("Error")
    ),
    [],
    `nothing failed after the clean marker; saw ${JSON.stringify(afterClean)}`
  );
});

test("a shutdown-time session COUNT reports unknown, never a fabricated 0", async () => {
  const shuttingDown = {
    sessions: {
      count: () =>
        Promise.reject(new Error("db-host is closed (op: sessions.count)")),
    },
  } as unknown as DbHostAgentDatabase;
  const reported: unknown[] = [];

  const count = await ipcSessionCount(shuttingDown, (error) =>
    reported.push(error)
  );

  assert.equal(count, null, "unknown, not 0 — the COUNT never ran");
  assert.deepEqual(reported, [], "and nothing was reported as a failure");
});

test("a real COUNT failure also reports unknown, and still reports the error", async () => {
  const broken = {
    sessions: {
      count: () => Promise.reject(new Error("SQLITE_BUSY: database is locked")),
    },
  } as unknown as DbHostAgentDatabase;
  const reported: unknown[] = [];

  const count = await ipcSessionCount(broken, (error) => reported.push(error));

  assert.equal(count, null, "unknown, not 0 — the COUNT never ran");
  assert.equal(reported.length, 1, "and the failure is still surfaced");
});

test("a COUNT that RAN still answers its real number", async () => {
  const healthy = {
    sessions: { count: () => Promise.resolve(41) },
  } as unknown as DbHostAgentDatabase;
  const reported: unknown[] = [];

  const count = await ipcSessionCount(healthy, (error) => reported.push(error));

  assert.equal(count, 41);
  assert.deepEqual(reported, []);
});

test("no perf wide event is emitted when the count is unknown", async () => {
  const events: DesktopIpcPerfEventInput[] = [];
  const shuttingDown = {
    sessions: {
      count: () =>
        Promise.reject(new Error("db-host is closed (op: sessions.count)")),
    },
  } as unknown as DbHostAgentDatabase;
  const instrumented = instrumentIpcPerf(
    DesktopIpcOperation.Usage,
    (input) => events.push(input),
    () => Promise.resolve({ items: [] }),
    { random: () => 0 }
  );

  await instrumented(shuttingDown);

  assert.deepEqual(
    events,
    [],
    "a wide event is either true or absent — never session_count: 0 by default"
  );
});
