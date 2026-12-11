import assert from "node:assert/strict";
import { describe, test } from "vitest";
import { CloudRegistrationStartupCoordinator } from "../src/main/cloud/cloud-registration-startup.js";
import { BOOT_ADMISSION_DEADLINE_MS } from "../src/main/lifecycle/boot-admission-deadline.js";
import { nodeTestTimers } from "./support/node-test-fake-timers.js";

describe("delayed cloud registration startup", () => {
  test("does not start after shutdown or while the cloud connection is disabled", async () => {
    let startCount = 0;
    const startup = new CloudRegistrationStartupCoordinator();
    const startCloudRegistration = () => {
      startCount += 1;
      return Promise.resolve();
    };

    await startup.startAfterInitialUi({
      isCloudConnectionEnabled: () => true,
      isShuttingDown: () => true,
      startCloudRegistration,
      waitForWindowReveal: () => Promise.resolve(),
      waitForInitialUi: () => Promise.resolve(),
      yieldToMainLoop: () => Promise.resolve(),
    });
    await startup.startAfterInitialUi({
      isCloudConnectionEnabled: () => false,
      isShuttingDown: () => false,
      startCloudRegistration,
      waitForWindowReveal: () => Promise.resolve(),
      waitForInitialUi: () => Promise.resolve(),
      yieldToMainLoop: () => Promise.resolve(),
    });

    assert.equal(startCount, 0);
  });

  test("does not start a superseded continuation after readiness resolves", async () => {
    let resolveReady: () => void = () => undefined;
    const ready = new Promise<void>((resolve) => {
      resolveReady = resolve;
    });
    let startCount = 0;
    const startup = new CloudRegistrationStartupCoordinator();
    const pending = startup.startAfterInitialUi({
      isCloudConnectionEnabled: () => true,
      isShuttingDown: () => false,
      startCloudRegistration: () => {
        startCount += 1;
        return Promise.resolve();
      },
      waitForWindowReveal: () => Promise.resolve(),
      waitForInitialUi: () => ready,
      yieldToMainLoop: () => Promise.resolve(),
    });

    startup.invalidate();
    resolveReady();
    await pending;

    assert.equal(startCount, 0);
  });

  test("ISS-5990 HEADLESS BOOT: starts registration when the window never reveals", async () => {
    const events: string[] = [];
    const startup = new CloudRegistrationStartupCoordinator();

    nodeTestTimers.enable(["setTimeout"]);
    try {
      const pending = startup.startAfterInitialUi({
        isCloudConnectionEnabled: () => true,
        isShuttingDown: () => false,
        startCloudRegistration: () => {
          events.push("registration-start");
          return Promise.resolve();
        },
        waitForWindowReveal: () => new Promise<void>(() => undefined),
        waitForInitialUi: () => Promise.resolve(),
        yieldToMainLoop: () => Promise.resolve(),
      });

      nodeTestTimers.tick(BOOT_ADMISSION_DEADLINE_MS - 1);
      await Promise.resolve();
      assert.deepEqual(events, []);

      nodeTestTimers.tick(1);
      await pending;
    } finally {
      nodeTestTimers.reset();
    }

    assert.deepEqual(events, ["registration-start"]);
  });

  test("ISS-5346: holds registration behind the window reveal, then the readiness gates", async () => {
    const events: string[] = [];
    let revealWindow: () => void = () => undefined;
    const revealed = new Promise<void>((resolve) => {
      revealWindow = resolve;
    });
    const startup = new CloudRegistrationStartupCoordinator();

    const pending = startup.startAfterInitialUi({
      isCloudConnectionEnabled: () => true,
      isShuttingDown: () => false,
      startCloudRegistration: () => {
        events.push("registration-start");
        return Promise.resolve();
      },
      waitForWindowReveal: () => revealed,
      waitForInitialUi: () => {
        events.push("readiness-wait");
        return Promise.resolve();
      },
      yieldToMainLoop: () => Promise.resolve(),
    });

    await Promise.resolve();
    assert.deepEqual(events, []);

    revealWindow();
    await pending;

    assert.deepEqual(events, ["readiness-wait", "registration-start"]);
  });
});
