import assert from "node:assert/strict";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  test,
  vi,
} from "vitest";
import type { createAgentDashboardDbHostLifecycle as CreateLifecycle } from "../src/main/dashboard/agent-dashboard-db-host-lifecycle.js";
import type { AgentDashboardDesignSystemRuntimeOptions } from "../src/main/dashboard/agent-dashboard-runtime-options.js";
import {
  type DbHostError,
  DbHostRequestKind,
  DbHostResponseKind,
} from "../src/main/database/db-host/db-host-protocol.js";
import {
  DB_HOST_RESTART_EXHAUSTED_RUNTIME_STATUS,
  DB_HOST_RESTART_EXHAUSTED_USER_REASON,
  MAX_DB_HOST_RESTART_ATTEMPTS,
} from "../src/main/database/db-host/db-host-restart-budget.js";
import { reportDbHostExitedUnexpectedly } from "../src/main/telemetry/db-host-exit-telemetry.js";
import { Observability } from "../src/main/telemetry/observability.js";
import type { DbHostExitDiagnostics } from "../src/main/telemetry/telemetry-protocol.js";
import type { EnrichedTelemetryEvent } from "../src/main/telemetry/telemetry-service.js";
import {
  type AgentMonitorRuntimeStatus,
  AgentMonitorRuntimeStatusKind,
} from "../src/shared/agent-monitor-status.js";
import type {
  DbHostChildExitListener,
  DbHostChildListenerArgs,
  DbHostChildMessageListener,
} from "./db-host-fake-child-support.js";
import {
  type ElectronModuleMock,
  registerElectronModuleMock,
} from "./helpers/electron-module-mock.js";
import { nodeTestTimers } from "./support/node-test-fake-timers.js";

const DB_HOST_EXIT_CATEGORY = "desktop.db_host.exited_unexpectedly";
const DB_HOST_RESTART_EXHAUSTED_CATEGORY = "desktop.db_host.restart_exhausted";
const MICROTASK_DRAIN_TURNS = 50;
const LIFECYCLE_BOOT_TIMEOUT_MS = 30_000;

afterEach(() => {
  Observability.reset();
  vi.restoreAllMocks();
});

function exitDiagnostics(
  overrides: Partial<DbHostExitDiagnostics> = {}
): DbHostExitDiagnostics {
  return {
    exitCode: 0,
    crashesInWindow: 1,
    backoffMs: 1000,
    rejectedOps: 3,
    restartAlreadyInFlight: false,
    ...overrides,
  };
}

function initCapturing(): EnrichedTelemetryEvent[] {
  const events: EnrichedTelemetryEvent[] = [];
  Observability.init({ telemetrySend: (event) => events.push(event) });
  return events;
}

async function drainMicrotasks(): Promise<void> {
  for (let turn = 0; turn < MICROTASK_DRAIN_TURNS; turn++) {
    await Promise.resolve();
  }
}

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
    readyError(message: string) {
      const initId = posted.find((m) => m.kind === DbHostRequestKind.Init)?.id;
      messageListener?.({
        kind: DbHostResponseKind.Ready,
        id: initId,
        error: { message } satisfies DbHostError,
      });
    },
    lastInvokeId(): number | undefined {
      return posted.filter((m) => m.kind === DbHostRequestKind.Invoke).at(-1)
        ?.id;
    },
  };
}

function runtimeOptions(
  userDataPath: string,
  onTerminalFailure: (reason: string) => void = () => {},
  setAgentMonitorRuntimeStatus: (
    status: AgentMonitorRuntimeStatus
  ) => void = () => {}
): AgentDashboardDesignSystemRuntimeOptions {
  return {
    getWindow: () => null,
    isTrustedSender: () => false,
    userDataPath,
    onTerminalFailure,
    setAgentMonitorRuntimeStatus,
  } as unknown as AgentDashboardDesignSystemRuntimeOptions;
}

function makeStillbornChild() {
  const stillborn = makeFakeChild();
  const realPost = stillborn.child.postMessage.bind(stillborn.child);
  stillborn.child.postMessage = (message: { kind: string; id?: number }) => {
    realPost(message);
    if (message.kind === DbHostRequestKind.Init) {
      stillborn.exit(1);
    }
  };
  return stillborn;
}

async function startLifecycleWithFakeChild(
  createAgentDashboardDbHostLifecycle: typeof CreateLifecycle,
  userDataPath: string
) {
  const children = [makeFakeChild(), makeFakeChild()];
  let spawnCount = 0;
  const logs: string[] = [];
  const lifecycle = createAgentDashboardDbHostLifecycle({
    options: runtimeOptions(userDataPath),
    log: (_scope, message) => logs.push(message),
    getPackScanCoordinator: () => null,
    fork: () => children[Math.min(spawnCount++, children.length - 1)].child,
  });

  while (children[0].posted.length === 0) {
    await new Promise((resolve) => setImmediate(resolve));
  }
  children[0].ready();
  await lifecycle.ready;

  return { lifecycle, children, logs };
}

describe("reportDbHostExitedUnexpectedly", () => {
  test("emits an error-severity monitored event with the exit counters", () => {
    const events = initCapturing();
    reportDbHostExitedUnexpectedly(exitDiagnostics());
    assert.equal(events.length, 1);
    assert.equal(events[0].category, DB_HOST_EXIT_CATEGORY);
    assert.equal(events[0].severity, "error");
    assert.deepEqual(events[0].diagnostics?.dbHostExit, exitDiagnostics());
  });

  test("carries the blast radius and the untrusted exit code verbatim", () => {
    const events = initCapturing();
    reportDbHostExitedUnexpectedly(
      exitDiagnostics({ exitCode: null, rejectedOps: 17 })
    );
    assert.equal(events[0].diagnostics?.dbHostExit?.exitCode, null);
    assert.equal(events[0].diagnostics?.dbHostExit?.rejectedOps, 17);
  });
});

describe("db-host lifecycle exit → telemetry (behavioral)", () => {
  let electronMock: ElectronModuleMock;
  let createLifecycle: typeof CreateLifecycle;

  beforeAll(async () => {
    electronMock = registerElectronModuleMock();
    ({ createAgentDashboardDbHostLifecycle: createLifecycle } = await import(
      "../src/main/dashboard/agent-dashboard-db-host-lifecycle.js"
    ));
  });

  afterAll(() => {
    electronMock.deregister();
  });

  beforeEach(() => {
    nodeTestTimers.enable(["setTimeout"]);
  });

  afterEach(() => {
    nodeTestTimers.reset();
  });

  test("an unexpected child exit reaches the telemetry emitter", {
    timeout: LIFECYCLE_BOOT_TIMEOUT_MS,
  }, async () => {
    const events = initCapturing();
    const { lifecycle, children } = await startLifecycleWithFakeChild(
      createLifecycle,
      "/tmp/iss-5715-lifecycle-exit"
    );

    const inFlight = lifecycle.agentDatabase.sessions
      .getById("session-1")
      .catch(() => {});
    await drainMicrotasks();
    assert.ok(
      children[0].lastInvokeId() !== undefined,
      "the invoke reached the child before the exit"
    );

    children[0].exit(0);
    await inFlight;

    const emitted = events.filter(
      (event) => event.category === DB_HOST_EXIT_CATEGORY
    );
    assert.equal(
      emitted.length,
      1,
      "an unexpected db-host exit must emit exactly one monitored event"
    );
    assert.equal(emitted[0].severity, "error");
    assert.equal(emitted[0].diagnostics?.dbHostExit?.rejectedOps, 1);
    assert.equal(
      emitted[0].diagnostics?.dbHostExit?.restartAlreadyInFlight,
      false
    );
    assert.equal(emitted[0].diagnostics?.dbHostExit?.crashesInWindow, 1);
  });

  test("an intentional shutdown exit raises no telemetry event", {
    timeout: LIFECYCLE_BOOT_TIMEOUT_MS,
  }, async () => {
    const events = initCapturing();
    const { lifecycle, children } = await startLifecycleWithFakeChild(
      createLifecycle,
      "/tmp/iss-5715-lifecycle-shutdown"
    );

    lifecycle.beginClosing();
    children[0].exit(0);
    await drainMicrotasks();

    assert.deepEqual(
      events.filter((event) => event.category === DB_HOST_EXIT_CATEGORY),
      [],
      "an expected shutdown exit must not emit the monitored event"
    );
  });

  test("an exhausted restart ladder reaches BOTH the telemetry emitter and the user", {
    timeout: LIFECYCLE_BOOT_TIMEOUT_MS,
  }, async () => {
    const events = initCapturing();
    const terminalReasons: string[] = [];
    const children = [makeFakeChild()];
    let spawnCount = 0;
    const lifecycle = createLifecycle({
      options: runtimeOptions("/tmp/iss-8776-lifecycle-exhausted", (reason) =>
        terminalReasons.push(reason)
      ),
      log: () => {},
      getPackScanCoordinator: () => null,
      fork: () => {
        spawnCount += 1;
        return spawnCount === 1
          ? children[0].child
          : makeStillbornChild().child;
      },
    });

    while (children[0].posted.length === 0) {
      await new Promise((resolve) => setImmediate(resolve));
    }
    children[0].ready();
    await lifecycle.ready;

    children[0].exit(1);
    for (let round = 0; round < MAX_DB_HOST_RESTART_ATTEMPTS * 3; round++) {
      nodeTestTimers.tick(900_000);
      await drainMicrotasks();
    }

    const exhausted = events.filter(
      (event) => event.category === DB_HOST_RESTART_EXHAUSTED_CATEGORY
    );
    assert.equal(
      exhausted.length,
      1,
      "the terminal state must reach the monitored channel exactly once"
    );
    assert.equal(exhausted[0].severity, "error");
    assert.equal(
      exhausted[0].diagnostics?.dbHostExit?.restartAttempts,
      MAX_DB_HOST_RESTART_ATTEMPTS,
      "the alert carries how many attempts actually failed"
    );
    assert.deepEqual(
      terminalReasons,
      [DB_HOST_RESTART_EXHAUSTED_USER_REASON],
      "and the user is told, through the same channel a boot-time DB refusal uses"
    );
  });

  test("exhaustion AFTER a healthy boot stops the runtime status reporting ready", {
    timeout: LIFECYCLE_BOOT_TIMEOUT_MS,
  }, async () => {
    initCapturing();
    const statuses: AgentMonitorRuntimeStatus[] = [];
    const children = [makeFakeChild()];
    let spawnCount = 0;
    const lifecycle = createLifecycle({
      options: runtimeOptions(
        "/tmp/iss-8776-lifecycle-status",
        () => {},
        (status) => statuses.push(status)
      ),
      log: () => {},
      getPackScanCoordinator: () => null,
      fork: () => {
        spawnCount += 1;
        return spawnCount === 1
          ? children[0].child
          : makeStillbornChild().child;
      },
    });

    while (children[0].posted.length === 0) {
      await new Promise((resolve) => setImmediate(resolve));
    }
    children[0].ready();
    await lifecycle.ready;
    assert.equal(
      statuses.length,
      0,
      "a healthy boot must publish nothing here — otherwise the assertion below cannot tell exhaustion from start-up noise"
    );

    children[0].exit(1);
    for (let round = 0; round < MAX_DB_HOST_RESTART_ATTEMPTS * 3; round++) {
      nodeTestTimers.tick(900_000);
      await drainMicrotasks();
    }

    assert.deepEqual(
      statuses,
      [DB_HOST_RESTART_EXHAUSTED_RUNTIME_STATUS],
      "exhaustion must publish exactly one failed runtime status"
    );
    assert.equal(statuses[0].kind, AgentMonitorRuntimeStatusKind.Failed);
    assert.equal(
      statuses[0].dbAhead,
      false,
      "a restart-ladder exhaustion says nothing about migrations, so it must not claim the DB-ahead treatment"
    );
    assert.equal(statuses[0].reason, DB_HOST_RESTART_EXHAUSTED_USER_REASON);
  });

  test("a store that REFUSED to open still has its later exit treated as expected", {
    timeout: LIFECYCLE_BOOT_TIMEOUT_MS,
  }, async () => {
    const events = initCapturing();
    const logs: string[] = [];
    const children = [makeFakeChild()];
    let spawnCount = 0;
    const lifecycle = createLifecycle({
      options: runtimeOptions("/tmp/iss-8776-lifecycle-refused"),
      log: (_scope, message) => logs.push(message),
      getPackScanCoordinator: () => null,
      fork: () => {
        spawnCount += 1;
        return spawnCount === 1
          ? children[0].child
          : makeStillbornChild().child;
      },
    });

    while (children[0].posted.length === 0) {
      await new Promise((resolve) => setImmediate(resolve));
    }
    children[0].readyError("migration refused: DB is ahead of this app");
    await assert.rejects(lifecycle.ready);

    children[0].exit(0);
    for (let round = 0; round < MAX_DB_HOST_RESTART_ATTEMPTS * 3; round++) {
      nodeTestTimers.tick(900_000);
      await drainMicrotasks();
    }

    assert.deepEqual(
      events.filter((event) => event.category === DB_HOST_EXIT_CATEGORY),
      [],
      "the refused store's own teardown is not a crash and must stay off the monitored channel"
    );
    assert.equal(
      spawnCount,
      1,
      "and nothing may re-fork a child whose store refuses deterministically"
    );
    assert.deepEqual(
      events.filter(
        (event) => event.category === DB_HOST_RESTART_EXHAUSTED_CATEGORY
      ),
      [],
      "a ladder that never armed cannot have exhausted"
    );
  });
});
