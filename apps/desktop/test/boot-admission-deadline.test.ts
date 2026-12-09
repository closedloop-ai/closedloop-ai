import assert from "node:assert/strict";
import { describe, test } from "vitest";
import {
  BOOT_ADMISSION_DEADLINE_MS,
  scheduleAfterBootAdmission,
  whenBootAdmissionAllowed,
} from "../src/main/lifecycle/boot-admission-deadline.js";
import { gatewayLog } from "../src/main/logging/gateway-logger.js";
import { nodeTestTimers } from "./support/node-test-fake-timers.js";

const ONDEADLINE_THROW = /gateway log sink unavailable/;

function neverRevealed(): Promise<void> {
  return new Promise<void>(() => undefined);
}

function flushMicrotasks(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

describe("ISS-5990 whenBootAdmissionAllowed", () => {
  test("HEADLESS BOOT: admits at the deadline when the reveal never comes", async () => {
    nodeTestTimers.enable(["setTimeout"]);
    try {
      const deadlines: number[] = [];
      let admitted = false;
      const pending = whenBootAdmissionAllowed({
        whenWindowRevealed: neverRevealed,
        onDeadline: () => deadlines.push(1),
      }).then(() => {
        admitted = true;
      });

      nodeTestTimers.tick(BOOT_ADMISSION_DEADLINE_MS - 1);
      await flushMicrotasks();
      assert.equal(admitted, false);

      nodeTestTimers.tick(1);
      await pending;

      assert.equal(admitted, true);
      assert.deepEqual(deadlines, [1]);
    } finally {
      nodeTestTimers.reset();
    }
  });

  test("HEALTHY BOOT: the reveal admits immediately, with no deadline report", async () => {
    nodeTestTimers.enable(["setTimeout"]);
    try {
      const deadlines: number[] = [];
      let settleReveal: () => void = () => undefined;
      const pending = whenBootAdmissionAllowed({
        whenWindowRevealed: () =>
          new Promise<void>((resolve) => {
            settleReveal = resolve;
          }),
        onDeadline: () => deadlines.push(1),
      });

      settleReveal();
      await pending;

      assert.deepEqual(deadlines, []);
    } finally {
      nodeTestTimers.reset();
    }
  });

  test("a reveal that already landed does not leave a timer to fire later", async () => {
    nodeTestTimers.enable(["setTimeout"]);
    try {
      const deadlines: number[] = [];
      await whenBootAdmissionAllowed({
        whenWindowRevealed: () => Promise.resolve(),
        onDeadline: () => deadlines.push(1),
      });

      nodeTestTimers.tick(BOOT_ADMISSION_DEADLINE_MS * 2);
      await flushMicrotasks();

      assert.deepEqual(deadlines, []);
    } finally {
      nodeTestTimers.reset();
    }
  });

  test("a reveal landing on the same turn as the deadline is reported once", async () => {
    nodeTestTimers.enable(["setTimeout"]);
    try {
      const deadlines: number[] = [];
      let admissions = 0;
      let settleReveal: () => void = () => undefined;
      const pending = whenBootAdmissionAllowed({
        whenWindowRevealed: () =>
          new Promise<void>((resolve) => {
            settleReveal = resolve;
          }),
        onDeadline: () => deadlines.push(1),
      }).then(() => {
        admissions += 1;
      });

      nodeTestTimers.tick(BOOT_ADMISSION_DEADLINE_MS);
      settleReveal();
      await pending;
      await flushMicrotasks();

      assert.equal(admissions, 1);
      assert.deepEqual(deadlines, [1]);
    } finally {
      nodeTestTimers.reset();
    }
  });

  test("a reveal wait that REJECTS still admits", async () => {
    nodeTestTimers.enable(["setTimeout"]);
    try {
      const deadlines: number[] = [];
      await whenBootAdmissionAllowed({
        whenWindowRevealed: () => Promise.reject(new Error("window torn down")),
        onDeadline: () => deadlines.push(1),
      });

      assert.deepEqual(deadlines, []);
    } finally {
      nodeTestTimers.reset();
    }
  });

  test("a reveal getter that throws SYNCHRONOUSLY still admits", async () => {
    nodeTestTimers.enable(["setTimeout"]);
    try {
      const deadlines: number[] = [];
      await whenBootAdmissionAllowed({
        whenWindowRevealed: () => {
          throw new Error("window already disposed");
        },
        onDeadline: () => deadlines.push(1),
      });

      assert.deepEqual(deadlines, []);
    } finally {
      nodeTestTimers.reset();
    }
  });

  test("an onDeadline that THROWS still admits", async () => {
    nodeTestTimers.enable(["setTimeout"]);
    try {
      let admitted = false;
      const pending = whenBootAdmissionAllowed({
        whenWindowRevealed: neverRevealed,
        onDeadline: () => {
          throw new Error("gateway log sink unavailable");
        },
      }).then(() => {
        admitted = true;
      });

      assert.throws(
        () => nodeTestTimers.tick(BOOT_ADMISSION_DEADLINE_MS),
        ONDEADLINE_THROW
      );
      await flushMicrotasks();

      assert.equal(
        admitted,
        true,
        "a throwing onDeadline must not strand boot admission; the promise never settles and every caller behind it never runs"
      );
      await pending;
    } finally {
      nodeTestTimers.reset();
    }
  });

  test("the deadline is armed at the call, not by the reveal being requested", async () => {
    nodeTestTimers.enable(["setTimeout"]);
    try {
      let revealWaitCalls = 0;
      let admitted = false;
      const pending = whenBootAdmissionAllowed({
        whenWindowRevealed: () => {
          revealWaitCalls += 1;
          return neverRevealed();
        },
        deadlineMs: 250,
      }).then(() => {
        admitted = true;
      });

      nodeTestTimers.tick(250);
      await pending;

      assert.equal(admitted, true);
      assert.equal(revealWaitCalls, 1);
    } finally {
      nodeTestTimers.reset();
    }
  });
});

describe("ISS-5990 scheduleAfterBootAdmission", () => {
  test("HEADLESS BOOT: runs the boot work even though the window never reveals", async () => {
    nodeTestTimers.enable(["setTimeout"]);
    try {
      let ran = false;
      let resolveRan: () => void = () => undefined;
      const didRun = new Promise<void>((resolve) => {
        resolveRan = resolve;
      });

      scheduleAfterBootAdmission(neverRevealed, () => {
        ran = true;
        resolveRan();
        return Promise.resolve();
      });

      nodeTestTimers.tick(BOOT_ADMISSION_DEADLINE_MS - 1);
      await flushMicrotasks();
      assert.equal(ran, false);

      nodeTestTimers.tick(1);
      await didRun;

      assert.equal(ran, true);
    } finally {
      nodeTestTimers.reset();
    }
  });

  test("boot work that REJECTS is reported, not thrown into boot", async () => {
    let resolveSettled: () => void = () => undefined;
    const settled = new Promise<void>((resolve) => {
      resolveSettled = resolve;
    });
    const before = gatewayLog.getEntries().length;

    scheduleAfterBootAdmission(
      () => Promise.resolve(),
      () => {
        resolveSettled();
        return Promise.reject(new Error("capture blew up"));
      }
    );

    await settled;
    await flushMicrotasks();

    const reported = gatewayLog
      .getEntries()
      .slice(before)
      .filter(
        (entry) =>
          entry.level === "warn" &&
          entry.message.includes(
            "Post-window boot task scheduling failed: capture blew up"
          )
      );
    assert.equal(reported.length, 1);
  });
});
