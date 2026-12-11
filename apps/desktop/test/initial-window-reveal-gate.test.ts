import assert from "node:assert/strict";
import { describe, test } from "vitest";
import {
  InitialWindowRevealGate,
  WindowRevealReason,
  WindowShowIntent,
} from "../src/main/lifecycle/initial-window-reveal-gate.js";
import { RendererReadinessGates } from "../src/main/lifecycle/renderer-readiness-gates.js";
import { nodeTestTimers } from "./support/node-test-fake-timers.js";

const INITIAL_WINDOW_REVEAL_FAIL_OPEN_MS = 2000;
const FAIL_OPEN_WARNING = /renderer mount timeout/;

type LoggedLine = { scope: string; message: string };

function createRecordingLog(): {
  info: (scope: string, message: string) => void;
  warn: (scope: string, message: string) => void;
  warnings: LoggedLine[];
} {
  const warnings: LoggedLine[] = [];
  return {
    info: () => undefined,
    warn: (scope, message) => {
      warnings.push({ scope, message });
    },
    warnings,
  };
}

function flushMicrotasks(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

describe("ISS-5346 InitialWindowRevealGate", () => {
  test("requestReveal does not reveal synchronously on renderer-ready", () => {
    const revealed: WindowRevealReason[] = [];
    let settleReadiness: (reason: WindowRevealReason) => void = () => undefined;
    const gate = new InitialWindowRevealGate({
      waitForReadiness: () =>
        new Promise<WindowRevealReason>((resolve) => {
          settleReadiness = resolve;
        }),
      reveal: (reason) => revealed.push(reason),
    });

    gate.requestReveal();

    assert.deepEqual(revealed, []);
    assert.equal(typeof settleReadiness, "function");
  });

  test("reveals with the mounted reason once the readiness wait resolves", async () => {
    const revealed: WindowRevealReason[] = [];
    const gate = new InitialWindowRevealGate({
      waitForReadiness: () => Promise.resolve(WindowRevealReason.AppMounted),
      reveal: (reason) => revealed.push(reason),
    });

    gate.requestReveal();
    await gate.whenRevealSettled();

    assert.deepEqual(revealed, [WindowRevealReason.AppMounted]);
  });

  test("reveals on the fail-open reason so a stuck renderer cannot hide the window", async () => {
    const revealed: WindowRevealReason[] = [];
    const gate = new InitialWindowRevealGate({
      waitForReadiness: () => Promise.resolve(WindowRevealReason.MountFailOpen),
      reveal: (reason) => revealed.push(reason),
    });

    gate.requestReveal();
    await gate.whenRevealSettled();

    assert.deepEqual(revealed, [WindowRevealReason.MountFailOpen]);
  });

  test("a readiness wait that throws still reveals the window and reports why", async () => {
    const revealed: WindowRevealReason[] = [];
    const errors: string[] = [];
    const gate = new InitialWindowRevealGate({
      waitForReadiness: () => Promise.reject(new Error("gates exploded")),
      reveal: (reason) => revealed.push(reason),
      onReadinessError: (message) => errors.push(message),
    });

    gate.requestReveal();
    await gate.whenRevealSettled();

    assert.deepEqual(revealed, [WindowRevealReason.MountWaitFailed]);
    assert.deepEqual(errors, ["gates exploded"]);
  });

  test("is one-shot: the post-mount renderer-ready does not start a second wait", async () => {
    let waits = 0;
    const revealed: WindowRevealReason[] = [];
    const gate = new InitialWindowRevealGate({
      waitForReadiness: () => {
        waits += 1;
        return Promise.resolve(WindowRevealReason.AppMounted);
      },
      reveal: (reason) => revealed.push(reason),
    });

    gate.requestReveal();
    gate.requestReveal();
    await gate.whenRevealSettled();

    assert.equal(waits, 1);
    assert.deepEqual(revealed, [WindowRevealReason.AppMounted]);
  });

  test("an app-activate show BEFORE the reveal arms the gate instead of showing", () => {
    const shownNow: string[] = [];
    const revealed: WindowRevealReason[] = [];
    let waits = 0;
    const gate = new InitialWindowRevealGate({
      waitForReadiness: () => {
        waits += 1;
        return new Promise<WindowRevealReason>(() => undefined);
      },
      reveal: (reason) => revealed.push(reason),
    });

    gate.requestShow(WindowShowIntent.AppActivated, () =>
      shownNow.push("show")
    );

    assert.deepEqual(shownNow, []);
    assert.deepEqual(revealed, []);
    assert.equal(waits, 1);
  });

  test("a USER-REQUESTED show BEFORE the reveal reveals immediately", () => {
    const shownNow: string[] = [];
    const revealed: WindowRevealReason[] = [];
    const gate = new InitialWindowRevealGate({
      waitForReadiness: () => new Promise<WindowRevealReason>(() => undefined),
      reveal: (reason) => revealed.push(reason),
    });

    gate.requestShow(WindowShowIntent.UserRequested, () =>
      shownNow.push("show")
    );

    assert.deepEqual(revealed, [WindowRevealReason.UserRequested]);
    assert.deepEqual(shownNow, ["show"]);
  });

  test("a user-requested reveal is not re-revealed when the mount later lands", async () => {
    const revealed: WindowRevealReason[] = [];
    let settleReadiness: (reason: WindowRevealReason) => void = () => undefined;
    const gate = new InitialWindowRevealGate({
      waitForReadiness: () =>
        new Promise<WindowRevealReason>((resolve) => {
          settleReadiness = resolve;
        }),
      reveal: (reason) => revealed.push(reason),
    });

    gate.requestReveal();
    gate.requestShow(WindowShowIntent.UserRequested, () => undefined);
    settleReadiness(WindowRevealReason.AppMounted);
    await flushMicrotasks();

    assert.deepEqual(revealed, [WindowRevealReason.UserRequested]);
  });

  test("an app-activate show queued during the hold runs when the reveal lands", async () => {
    const shownNow: string[] = [];
    const revealed: WindowRevealReason[] = [];
    let settleReadiness: (reason: WindowRevealReason) => void = () => undefined;
    const gate = new InitialWindowRevealGate({
      waitForReadiness: () =>
        new Promise<WindowRevealReason>((resolve) => {
          settleReadiness = resolve;
        }),
      reveal: (reason) => revealed.push(reason),
    });

    gate.requestShow(WindowShowIntent.AppActivated, () =>
      shownNow.push("show")
    );
    assert.deepEqual(shownNow, []);

    settleReadiness(WindowRevealReason.AppMounted);
    await flushMicrotasks();

    assert.deepEqual(revealed, [WindowRevealReason.AppMounted]);
    assert.deepEqual(shownNow, ["show"]);
  });

  test("a queued show still runs when the readiness wait REJECTS", async () => {
    const shownNow: string[] = [];
    const revealed: WindowRevealReason[] = [];
    let rejectReadiness: (error: Error) => void = () => undefined;
    const gate = new InitialWindowRevealGate({
      waitForReadiness: () =>
        new Promise<WindowRevealReason>((_resolve, reject) => {
          rejectReadiness = reject;
        }),
      reveal: (reason) => revealed.push(reason),
    });

    gate.requestShow(WindowShowIntent.AppActivated, () =>
      shownNow.push("show")
    );
    rejectReadiness(new Error("mount wait blew up"));
    await flushMicrotasks();

    assert.deepEqual(revealed, [WindowRevealReason.MountWaitFailed]);
    assert.deepEqual(shownNow, ["show"]);
  });

  test("reset DROPS a show queued against the disposed window", async () => {
    const shownNow: string[] = [];
    let settleFirstWait: (reason: WindowRevealReason) => void = () => undefined;
    const gate = new InitialWindowRevealGate({
      waitForReadiness: () =>
        new Promise<WindowRevealReason>((resolve) => {
          settleFirstWait = resolve;
        }),
      reveal: () => undefined,
    });

    gate.requestShow(WindowShowIntent.AppActivated, () =>
      shownNow.push("show")
    );
    gate.reset();
    settleFirstWait(WindowRevealReason.AppMounted);
    await flushMicrotasks();

    assert.deepEqual(shownNow, []);
  });

  test("an explicit show AFTER the reveal shows immediately", async () => {
    const shownNow: string[] = [];
    const gate = new InitialWindowRevealGate({
      waitForReadiness: () => Promise.resolve(WindowRevealReason.AppMounted),
      reveal: () => undefined,
    });

    gate.requestReveal();
    await gate.whenRevealSettled();
    gate.requestShow(WindowShowIntent.UserRequested, () =>
      shownNow.push("show")
    );

    assert.deepEqual(shownNow, ["show"]);
  });

  test("an explicit show after a FAIL-OPEN reveal also shows immediately", async () => {
    const shownNow: string[] = [];
    const gate = new InitialWindowRevealGate({
      waitForReadiness: () => Promise.resolve(WindowRevealReason.MountFailOpen),
      reveal: () => undefined,
    });

    gate.requestReveal();
    await gate.whenRevealSettled();
    gate.requestShow(WindowShowIntent.UserRequested, () =>
      shownNow.push("show")
    );

    assert.deepEqual(shownNow, ["show"]);
  });

  test("a reset re-closes the app-activate show path for the rebuilt window", () => {
    const shownNow: string[] = [];
    const gate = new InitialWindowRevealGate({
      waitForReadiness: () => new Promise<WindowRevealReason>(() => undefined),
      reveal: () => undefined,
    });

    gate.requestReveal();
    gate.reset();
    gate.requestShow(WindowShowIntent.AppActivated, () =>
      shownNow.push("show")
    );

    assert.deepEqual(shownNow, []);
  });

  test("reset re-arms the gate for a rebuilt window", async () => {
    let waits = 0;
    const gate = new InitialWindowRevealGate({
      waitForReadiness: () => {
        waits += 1;
        return Promise.resolve(WindowRevealReason.AppMounted);
      },
      reveal: () => undefined,
    });

    gate.requestReveal();
    await gate.whenRevealSettled();
    gate.reset();
    gate.requestReveal();
    await gate.whenRevealSettled();

    assert.equal(waits, 2);
  });

  test("reset INVALIDATES a reveal still pending for the disposed window", async () => {
    const revealed: WindowRevealReason[] = [];
    let settleFirstWait: (reason: WindowRevealReason) => void = () => undefined;
    const gate = new InitialWindowRevealGate({
      waitForReadiness: () =>
        new Promise<WindowRevealReason>((resolve) => {
          settleFirstWait = resolve;
        }),
      reveal: (reason) => revealed.push(reason),
    });

    gate.requestReveal();
    gate.reset();
    settleFirstWait(WindowRevealReason.MountFailOpen);
    await flushMicrotasks();

    assert.deepEqual(revealed, []);
  });

  test("reset also invalidates a pending reveal whose wait REJECTS", async () => {
    const revealed: WindowRevealReason[] = [];
    const errors: string[] = [];
    let rejectFirstWait: (error: Error) => void = () => undefined;
    const gate = new InitialWindowRevealGate({
      waitForReadiness: () =>
        new Promise<WindowRevealReason>((_resolve, reject) => {
          rejectFirstWait = reject;
        }),
      reveal: (reason) => revealed.push(reason),
      onReadinessError: (message) => errors.push(message),
    });

    gate.requestReveal();
    gate.reset();
    rejectFirstWait(new Error("torn down mid-wait"));
    await flushMicrotasks();

    assert.deepEqual(revealed, []);
    assert.deepEqual(errors, []);
  });

  test("after a reset the NEW window's own wait still reveals it", async () => {
    const revealed: WindowRevealReason[] = [];
    let settleWait: (reason: WindowRevealReason) => void = () => undefined;
    const gate = new InitialWindowRevealGate({
      waitForReadiness: () =>
        new Promise<WindowRevealReason>((resolve) => {
          settleWait = resolve;
        }),
      reveal: (reason) => revealed.push(reason),
    });

    gate.requestReveal();
    const settleStaleWait = settleWait;
    gate.reset();
    gate.requestReveal();
    settleStaleWait(WindowRevealReason.MountFailOpen);
    settleWait(WindowRevealReason.AppMounted);
    await gate.whenRevealSettled();
    await flushMicrotasks();

    assert.deepEqual(revealed, [WindowRevealReason.AppMounted]);
  });
});

describe("ISS-5346 waitForInitialWindowRevealReadiness", () => {
  test("does not resolve until the renderer app has mounted", async () => {
    const gates = new RendererReadinessGates(createRecordingLog());
    let settled: WindowRevealReason | null = null;
    const pending = gates
      .waitForInitialWindowRevealReadiness()
      .then((reason) => {
        settled = reason;
        return reason;
      });

    await flushMicrotasks();
    assert.equal(settled, null);

    gates.notifyRendererMounted();
    assert.equal(await pending, WindowRevealReason.AppMounted);
  });

  test("resolves immediately when the renderer mounted before the wait", async () => {
    const gates = new RendererReadinessGates(createRecordingLog());
    gates.notifyRendererMounted();

    assert.equal(
      await gates.waitForInitialWindowRevealReadiness(),
      WindowRevealReason.AppMounted
    );
  });

  test("requires a fresh mount after the renderer generation is reset", async () => {
    const gates = new RendererReadinessGates(createRecordingLog());
    gates.notifyRendererMounted();
    gates.resetRendererMounted();
    let settled = false;
    const pending = gates.whenInitialRendererMounted().then(() => {
      settled = true;
    });

    await flushMicrotasks();
    assert.equal(settled, false);
    gates.notifyRendererMounted();
    await pending;
    assert.equal(settled, true);
  });

  test("the DOWNSTREAM dashboard gates do not release the reveal", async () => {
    const gates = new RendererReadinessGates(createRecordingLog());
    let settled: WindowRevealReason | null = null;
    const pending = gates
      .waitForInitialWindowRevealReadiness()
      .then((reason) => {
        settled = reason;
        return reason;
      });

    gates.notifyInitialDashboardDataServed();
    gates.notifyInitialRendererLiveDbIdle();
    await flushMicrotasks();
    assert.equal(settled, null);

    gates.notifyRendererMounted();
    assert.equal(await pending, WindowRevealReason.AppMounted);
  });

  test("FAIL-OPEN: a renderer that never mounts still reveals, at its bound, with the reason logged", async () => {
    const log = createRecordingLog();
    const gates = new RendererReadinessGates(log);

    nodeTestTimers.enable(["setTimeout"]);
    try {
      let settled: WindowRevealReason | null = null;
      const pending = gates
        .waitForInitialWindowRevealReadiness()
        .then((reason) => {
          settled = reason;
          return reason;
        });

      nodeTestTimers.tick(INITIAL_WINDOW_REVEAL_FAIL_OPEN_MS - 1);
      await flushMicrotasks();
      assert.equal(settled, null);

      nodeTestTimers.tick(1);
      assert.equal(await pending, WindowRevealReason.MountFailOpen);
    } finally {
      nodeTestTimers.reset();
    }

    assert.equal(log.warnings.length, 1);
    assert.equal(log.warnings[0]?.scope, "startup");
    assert.match(log.warnings[0]?.message ?? "", FAIL_OPEN_WARNING);
  });

  test("a mount landing on the same turn as the timer is a gated reveal, not a fail-open", async () => {
    const log = createRecordingLog();
    const gates = new RendererReadinessGates(log);

    nodeTestTimers.enable(["setTimeout"]);
    try {
      const pending = gates.waitForInitialWindowRevealReadiness();
      nodeTestTimers.tick(INITIAL_WINDOW_REVEAL_FAIL_OPEN_MS);
      gates.notifyRendererMounted();

      assert.equal(await pending, WindowRevealReason.AppMounted);
    } finally {
      nodeTestTimers.reset();
    }

    assert.deepEqual(log.warnings, []);
  });
});
