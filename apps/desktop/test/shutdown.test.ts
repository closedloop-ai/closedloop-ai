import assert from "node:assert/strict";
import { describe, test } from "vitest";
import {
  runShutdownSequence,
  type ShutdownDeps,
  type ShutdownFailure,
} from "../src/main/lifecycle/shutdown.js";

function makeStubDeps(overrides?: Partial<ShutdownDeps>) {
  const calls: string[] = [];
  const deps: ShutdownDeps = {
    updateCheckTimer: null,
    clearUpdateCheckTimer: () => {
      calls.push("clearUpdateCheckTimer");
    },
    observability: {
      shutdown: async () => {
        calls.push("observability.shutdown");
      },
    },
    cloudRegistration: {
      stop: () => {
        calls.push("cloudRegistration.stop");
      },
    },
    agentMonitor: {
      stop: () => {
        calls.push("agentMonitor.stop");
      },
    },
    server: {
      stop: async () => {
        calls.push("server.stop");
      },
    },
    desktopWindow: {
      dispose: () => {
        calls.push("desktopWindow.dispose");
      },
    },
    tray: {
      dispose: () => {
        calls.push("tray.dispose");
      },
    },
    ...overrides,
  };
  return { deps, calls };
}

type ScheduledTimer = { id: number; callback: () => void; ms: number };

function makeFakeScheduler() {
  const timers = new Map<number, ScheduledTimer>();
  let nextId = 1;
  const setTimeoutFn = ((callback: () => void, ms?: number) => {
    const id = nextId;
    nextId += 1;
    timers.set(id, { id, callback, ms: ms ?? 0 });
    return id as unknown as ReturnType<typeof setTimeout>;
  }) as unknown as typeof setTimeout;
  const clearedIds: number[] = [];
  const originalClearTimeout = globalThis.clearTimeout;
  globalThis.clearTimeout = ((id: unknown) => {
    if (typeof id === "number") {
      clearedIds.push(id);
      timers.delete(id);
    }
  }) as typeof clearTimeout;

  const fireTimersWithDelay = (ms: number): boolean => {
    let fired = false;
    for (const timer of [...timers.values()]) {
      if (timer.ms === ms) {
        timers.delete(timer.id);
        timer.callback();
        fired = true;
      }
    }
    return fired;
  };

  return {
    setTimeoutFn,
    fireTimersWithDelay,
    settleFiring: async <T>(promise: Promise<T>, ms: number): Promise<T> => {
      let settled = false;
      let value: T | undefined;
      let error: unknown;
      let rejected = false;
      promise.then(
        (resolved) => {
          settled = true;
          value = resolved;
        },
        (rejection) => {
          settled = true;
          rejected = true;
          error = rejection;
        }
      );
      const idsWithDelay = () =>
        new Set(
          [...timers.values()]
            .filter((timer) => timer.ms === ms)
            .map((timer) => timer.id)
        );
      const maxIterations = 200;
      let iteration = 0;
      let before = idsWithDelay();
      while (!settled && iteration < maxIterations) {
        await drainMicrotasks();
        iteration += 1;
        if (settled) {
          break;
        }
        const after = idsWithDelay();
        const stableHungIds = [...after].filter((id) => before.has(id));
        for (const id of stableHungIds) {
          const timer = timers.get(id);
          if (timer) {
            timers.delete(id);
            timer.callback();
          }
        }
        before = idsWithDelay();
      }
      await drainMicrotasks();
      if (!settled) {
        throw new Error(
          `settleFiring: sequence did not settle within ${maxIterations} iterations (delay ${ms}ms) — it is hung`
        );
      }
      if (rejected) {
        throw error;
      }
      return value as T;
    },
    pendingDelays: () => [...timers.values()].map((timer) => timer.ms),
    clearedIds,
    restore: () => {
      globalThis.clearTimeout = originalClearTimeout;
    },
  };
}

async function drainMicrotasks(times = 20): Promise<void> {
  for (let index = 0; index < times; index += 1) {
    await Promise.resolve();
  }
}

async function flushMicrotasks(times = 5): Promise<void> {
  for (let index = 0; index < times; index += 1) {
    await Promise.resolve();
  }
}

describe("runShutdownSequence", () => {
  test("clean path: all deps succeed, cleanup steps called in order", async () => {
    const { deps, calls } = makeStubDeps();

    const result = await runShutdownSequence(deps);

    assert.equal(result, "clean");
    assert.deepEqual(calls, [
      "clearUpdateCheckTimer",
      "observability.shutdown",
      "cloudRegistration.stop",
      "agentMonitor.stop",
      "server.stop",
      "desktopWindow.dispose",
      "tray.dispose",
    ]);
  });

  test("hung observability.shutdown flush times out and the sequence completes cleanly (ISS-4585)", async () => {
    const scheduler = makeFakeScheduler();
    const logs: string[] = [];
    const failures: ShutdownFailure[] = [];
    const { deps, calls } = makeStubDeps({
      observability: {
        shutdown: () => new Promise<void>(() => {}),
      },
      log: (message) => logs.push(message),
      reportFailure: (failure) => failures.push(failure),
    });

    try {
      const result = await scheduler.settleFiring(
        runShutdownSequence(deps, {
          phaseTimeoutMs: 3000,
          setTimeoutFn: scheduler.setTimeoutFn,
        }),
        3000
      );

      assert.equal(result, "clean");
      assert.deepEqual(calls, [
        "clearUpdateCheckTimer",
        "cloudRegistration.stop",
        "agentMonitor.stop",
        "server.stop",
        "desktopWindow.dispose",
        "tray.dispose",
      ]);
      assert.equal(failures.length, 0);
      assert.match(
        logs.join("\n"),
        /shutdown phase timed out after 3000ms: observability\.shutdown — proceeding to exit/
      );
      assert.match(logs.join("\n"), /shutdown sequence end: clean/);
    } finally {
      scheduler.restore();
    }
  });

  test("hung REQUIRED phase does not block later phases but reports timed_out", async () => {
    const scheduler = makeFakeScheduler();
    const failures: ShutdownFailure[] = [];
    const logs: string[] = [];
    const { deps, calls } = makeStubDeps({
      agentMonitor: {
        stop: () => new Promise<void>(() => {}),
      },
      log: (message) => logs.push(message),
      reportFailure: (failure) => failures.push(failure),
    });

    try {
      const result = await scheduler.settleFiring(
        runShutdownSequence(deps, {
          phaseTimeoutMs: 3000,
          setTimeoutFn: scheduler.setTimeoutFn,
        }),
        3000
      );

      assert.equal(result, "timed_out");
      assert.deepEqual(calls, [
        "clearUpdateCheckTimer",
        "observability.shutdown",
        "cloudRegistration.stop",
        "server.stop",
        "desktopWindow.dispose",
        "tray.dispose",
      ]);
      assert.equal(failures.length, 1);
      assert.equal(failures[0].result, "timed_out");
      assert.equal(failures[0].phase, "agentMonitor.stop");
      assert.match(
        logs.join("\n"),
        /shutdown sequence end: timed_out phase=agentMonitor\.stop/
      );
    } finally {
      scheduler.restore();
    }
  });

  test("overall deadline still reports timed_out when a phase stays hung past every deadline", async () => {
    const scheduler = makeFakeScheduler();
    const failures: ShutdownFailure[] = [];
    const logs: string[] = [];
    const { deps } = makeStubDeps({
      server: {
        stop: () => new Promise<void>(() => {}),
      },
      log: (message) => logs.push(message),
      reportFailure: (failure) => failures.push(failure),
    });

    try {
      const shutdownPromise = runShutdownSequence(deps, {
        timeoutMs: 5000,
        phaseTimeoutMs: 10_000,
        setTimeoutFn: scheduler.setTimeoutFn,
      });

      await flushMicrotasks(50);
      scheduler.fireTimersWithDelay(5000);

      const result = await shutdownPromise;

      assert.equal(result, "timed_out");
      assert.equal(failures.length, 1);
      assert.equal(failures[0].result, "timed_out");
      assert.equal(failures[0].phase, "server.stop");
      assert.match(logs.join("\n"), /shutdown sequence end: timed_out/);
    } finally {
      scheduler.restore();
    }
  });

  test("hung REQUIRED server.stop times out at the PHASE deadline (before the overall) and still reports timed_out (whitlockk)", async () => {
    const scheduler = makeFakeScheduler();
    const failures: ShutdownFailure[] = [];
    const logs: string[] = [];
    const { deps, calls } = makeStubDeps({
      server: {
        stop: () => new Promise<void>(() => {}),
      },
      log: (message) => logs.push(message),
      reportFailure: (failure) => failures.push(failure),
    });

    try {
      const result = await scheduler.settleFiring(
        runShutdownSequence(deps, {
          timeoutMs: 5000,
          phaseTimeoutMs: 3000,
          setTimeoutFn: scheduler.setTimeoutFn,
        }),
        3000
      );

      assert.equal(result, "timed_out");
      assert.deepEqual(calls, [
        "clearUpdateCheckTimer",
        "observability.shutdown",
        "cloudRegistration.stop",
        "agentMonitor.stop",
        "desktopWindow.dispose",
        "tray.dispose",
      ]);
      assert.equal(failures.length, 1);
      assert.equal(failures[0].result, "timed_out");
      assert.equal(failures[0].phase, "server.stop");
      assert.match(
        logs.join("\n"),
        /shutdown sequence end: timed_out phase=server\.stop/
      );
    } finally {
      scheduler.restore();
    }
  });

  test("failed path: a rejecting phase still reports failure and proceeds (behavior preserved)", async () => {
    const failures: ShutdownFailure[] = [];
    const { deps } = makeStubDeps({
      server: {
        stop: () => Promise.reject(new Error("stop failed")),
      },
      reportFailure: (failure) => failures.push(failure),
    });

    const neverTimeout = (() =>
      42 as unknown as ReturnType<
        typeof setTimeout
      >) as unknown as typeof setTimeout;

    const result = await runShutdownSequence(deps, {
      setTimeoutFn: neverTimeout,
    });

    assert.equal(result, "failed");
    assert.equal(failures.length, 1);
    assert.deepEqual(
      {
        result: failures[0].result,
        phase: failures[0].phase,
        error: failures[0].error,
      },
      {
        result: "failed",
        phase: "server.stop",
        error: "stop failed",
      }
    );
  });

  test("shutdown telemetry callback failures are swallowed", async () => {
    const { deps } = makeStubDeps({
      server: {
        stop: () => Promise.reject(new Error("stop failed")),
      },
      reportFailure: () => {
        throw new Error("telemetry unavailable");
      },
    });

    const neverTimeout = (() =>
      42 as unknown as ReturnType<
        typeof setTimeout
      >) as unknown as typeof setTimeout;

    const result = await runShutdownSequence(deps, {
      setTimeoutFn: neverTimeout,
    });

    assert.equal(result, "failed");
  });

  test("overall deadline timer is cleared after cleanup resolves (no leaked handles)", async () => {
    const scheduler = makeFakeScheduler();
    const { deps } = makeStubDeps();

    try {
      const result = await runShutdownSequence(deps, {
        setTimeoutFn: scheduler.setTimeoutFn,
      });

      assert.equal(result, "clean");
      assert.deepEqual(scheduler.pendingDelays(), []);
      assert.ok(
        scheduler.clearedIds.length > 0,
        "at least one timer should have been cleared"
      );
    } finally {
      scheduler.restore();
    }
  });

  test("ISS-4903: a sync lane that did not drain before the sequence makes the verdict timed_out, never clean", async () => {
    const logs: string[] = [];
    const failures: ShutdownFailure[] = [];
    const { deps, calls } = makeStubDeps({
      log: (message) => {
        logs.push(message);
      },
      reportFailure: (failure) => {
        failures.push(failure);
      },
      priorIncompletePhases: ["transcriptSync.quiesce"],
    });

    const result = await runShutdownSequence(deps);

    assert.equal(
      result,
      "timed_out",
      "shutdown must not report clean while a lane was still executing work"
    );
    assert.equal(failures.length, 1, "the un-drained lane is reported");
    assert.equal(failures[0].result, "timed_out");
    assert.equal(
      failures[0].phase,
      "transcriptSync.quiesce",
      "the verdict names the step that did not drain"
    );
    assert.ok(
      logs.some((line) =>
        line.includes(
          "shutdown pre-sequence steps did not drain: transcriptSync.quiesce"
        )
      ),
      "the log states WHY this run cannot be clean, at sequence start"
    );
    assert.ok(
      !logs.includes("shutdown sequence end: clean"),
      "the clean marker must never be emitted over live work"
    );
    assert.deepEqual(calls, [
      "clearUpdateCheckTimer",
      "observability.shutdown",
      "cloudRegistration.stop",
      "agentMonitor.stop",
      "server.stop",
      "desktopWindow.dispose",
      "tray.dispose",
    ]);
  });

  test("ISS-4903: an EMPTY prior-incomplete list still reports clean (drained lanes are not a failure)", async () => {
    const logs: string[] = [];
    const { deps } = makeStubDeps({
      log: (message) => {
        logs.push(message);
      },
      priorIncompletePhases: [],
    });

    assert.equal(await runShutdownSequence(deps), "clean");
    assert.ok(
      logs.includes("shutdown sequence end: clean"),
      "a fully drained teardown is still allowed to be clean"
    );
    assert.ok(
      !logs.some((line) => line.includes("did not drain")),
      "no un-drained diagnostic when every lane drained"
    );
  });

  test("ISS-4903: the EARLIEST un-drained step wins over a later required-phase timeout", async () => {
    const scheduler = makeFakeScheduler();
    const failures: ShutdownFailure[] = [];
    const { deps } = makeStubDeps({
      server: { stop: () => new Promise<void>(() => undefined) },
      reportFailure: (failure) => {
        failures.push(failure);
      },
      priorIncompletePhases: ["transcriptSync.quiesce"],
    });

    try {
      const pending = runShutdownSequence(deps, {
        setTimeoutFn: scheduler.setTimeoutFn,
      });
      const result = await scheduler.settleFiring(pending, 3000);

      assert.equal(result, "timed_out");
      assert.equal(failures[0].phase, "transcriptSync.quiesce");
    } finally {
      scheduler.restore();
    }
  });
});
