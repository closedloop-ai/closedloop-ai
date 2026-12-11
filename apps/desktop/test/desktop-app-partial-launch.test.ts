import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { ElectronApplication, Page } from "@playwright/test";
import { afterAll, describe, test } from "vitest";
import { launchAuthenticatedDesktopApp } from "./e2e/helpers/authenticated-desktop-app.js";
import {
  discardPartialLaunch,
  type ElectronLauncher,
  hasProcessExited,
  launchDesktopApp,
  USER_DATA_DIR_ARG,
} from "./e2e/helpers/desktop-app.js";

const SEEDED_LAUNCH_FAILURE_MESSAGE =
  "harness_launch_failure: the Electron app did not come up";
const PLAYWRIGHT_CAUSE_MESSAGE = "Process failed to launch!";

type LaunchObservation = {
  child: ChildProcess;
  processAliveAtRejection: boolean;
  userDataDirAtRejection: string | undefined;
};

const spawnedChildren: ChildProcess[] = [];

afterAll(() => {
  for (const child of spawnedChildren) {
    if (!hasProcessExited(child)) {
      child.kill("SIGKILL");
    }
  }
});

async function spawnRealChild(): Promise<ChildProcess> {
  const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], {
    stdio: "ignore",
  });
  spawnedChildren.push(child);
  await new Promise<void>((resolve, reject) => {
    child.once("spawn", resolve);
    child.once("error", reject);
  });
  return child;
}

function isProcessAlive(child: ChildProcess): boolean {
  if (child.pid === undefined) {
    return false;
  }
  try {
    process.kill(child.pid, 0);
    return true;
  } catch {
    return false;
  }
}

function rejectingLauncher(
  observations: LaunchObservation[]
): ElectronLauncher {
  return async (launchOptions) => {
    const child = await spawnRealChild();
    const userDataDir = userDataDirFromArgs(launchOptions?.args);
    return {
      close: async () => {},
      process: () => child,
      firstWindow: () => {
        observations.push({
          child,
          processAliveAtRejection: isProcessAlive(child),
          userDataDirAtRejection:
            userDataDir !== undefined && fs.existsSync(userDataDir)
              ? userDataDir
              : undefined,
        });
        return Promise.reject(
          new Error(SEEDED_LAUNCH_FAILURE_MESSAGE, {
            cause: new Error(PLAYWRIGHT_CAUSE_MESSAGE),
          })
        );
      },
    } as ElectronApplication;
  };
}

function succeedingLauncher(spawned: ChildProcess[]): ElectronLauncher {
  return async () => {
    const child = await spawnRealChild();
    spawned.push(child);
    return {
      close: async () => {},
      process: () => child,
      firstWindow: async () =>
        ({
          evaluate: async () => undefined,
          on: () => {},
          waitForLoadState: async () => {},
        }) as unknown as Page,
    } as ElectronApplication;
  };
}

function userDataDirFromArgs(args: string[] | undefined): string | undefined {
  const flag = args?.find((arg) => arg.startsWith(USER_DATA_DIR_ARG));
  return flag?.slice(USER_DATA_DIR_ARG.length);
}

function onlyObservation(observations: LaunchObservation[]): LaunchObservation {
  const observation = observations[0];
  if (observations.length !== 1 || !observation) {
    throw new Error(
      `the injected launcher should have been reached exactly once, saw ${observations.length}`
    );
  }
  return observation;
}

describe("launchDesktopApp partial launch", () => {
  test("kills the spawned process and removes the temp profile", async () => {
    const observations: LaunchObservation[] = [];

    await assert.rejects(() =>
      launchDesktopApp({
        userDataPrefix: "iss-6929-partial-",
        launchElectron: rejectingLauncher(observations),
      })
    );

    const observed = onlyObservation(observations);
    assert.equal(
      observed.processAliveAtRejection,
      true,
      "no process was alive when firstWindow() rejected — nothing was leaked, so nothing was proven cleaned up"
    );
    assert.ok(
      observed.userDataDirAtRejection,
      "no temp profile existed when firstWindow() rejected"
    );

    assert.deepEqual(
      {
        processExited: hasProcessExited(observed.child),
        profileRemoved: !fs.existsSync(observed.userDataDirAtRejection),
      },
      { processExited: true, profileRemoved: true }
    );
  });

  test("re-throws the launch failure with its message and cause intact", async () => {
    const observations: LaunchObservation[] = [];
    const thrown = await launchDesktopApp({
      userDataPrefix: "iss-6929-diagnosis-",
      launchElectron: rejectingLauncher(observations),
    }).then(
      () => undefined,
      (error: unknown) => error
    );

    onlyObservation(observations);
    assert.ok(thrown instanceof Error);
    assert.equal(thrown.message, SEEDED_LAUNCH_FAILURE_MESSAGE);
    assert.ok(thrown.cause instanceof Error);
    assert.equal(thrown.cause.message, PLAYWRIGHT_CAUSE_MESSAGE);
  });

  test("keeps a caller-owned profile the caller asked to keep", async () => {
    const observations: LaunchObservation[] = [];
    const userDataDir = fs.mkdtempSync(
      path.join(os.tmpdir(), "iss-6929-kept-")
    );

    try {
      await assert.rejects(() =>
        launchDesktopApp({
          userDataDir,
          keepUserDataDir: true,
          launchElectron: rejectingLauncher(observations),
        })
      );

      const observed = onlyObservation(observations);
      assert.equal(observed.processAliveAtRejection, true);
      assert.equal(
        hasProcessExited(observed.child),
        true,
        "the Electron process handle was left open"
      );
      assert.equal(fs.existsSync(userDataDir), true);
    } finally {
      fs.rmSync(userDataDir, { recursive: true, force: true });
    }
  });

  test("removes the temp profile when the launch itself never resolves", async () => {
    let profileAtLaunch: string | undefined;
    let profileExistedAtLaunch = false;

    await assert.rejects(() =>
      launchDesktopApp({
        userDataPrefix: "iss-6929-launch-fail-",
        beforeLaunch: (dir) => {
          profileAtLaunch = dir;
          profileExistedAtLaunch = fs.existsSync(dir);
        },
        launchElectron: () =>
          Promise.reject(new Error(PLAYWRIGHT_CAUSE_MESSAGE)),
      })
    );

    assert.ok(profileAtLaunch, "no profile was created before the launch");
    assert.equal(profileExistedAtLaunch, true);
    assert.equal(
      fs.existsSync(profileAtLaunch),
      false,
      "a launch that never resolved left its temp profile on disk"
    );
  });

  test("leaves a successful launch running with its profile in place", async () => {
    const spawned: ChildProcess[] = [];

    const launched = await launchDesktopApp({
      launchElectron: succeedingLauncher(spawned),
      keepFirstRunState: true,
      userDataPrefix: "iss-6929-success-",
    });

    try {
      const child = spawned[0];
      assert.equal(spawned.length, 1);
      assert.ok(child);
      assert.equal(
        hasProcessExited(child),
        false,
        "the teardown ran on a launch that succeeded"
      );
      assert.equal(fs.existsSync(launched.userDataDir), true);
    } finally {
      await launched.cleanup();
    }

    assert.equal(fs.existsSync(launched.userDataDir), false);
  });
});

describe("launchAuthenticatedDesktopApp partial launch", () => {
  test("kills the spawned process and hands back the launch failure", async () => {
    const observations: LaunchObservation[] = [];
    const userDataDir = fs.mkdtempSync(
      path.join(os.tmpdir(), "iss-6929-auth-")
    );

    try {
      const thrown = await launchAuthenticatedDesktopApp({
        userDataDir,
        launchElectron: rejectingLauncher(observations),
      }).then(
        () => undefined,
        (error: unknown) => error
      );

      const observed = onlyObservation(observations);
      assert.equal(
        observed.processAliveAtRejection,
        true,
        "no process was alive when firstWindow() rejected — nothing was leaked, so nothing was proven cleaned up"
      );
      assert.deepEqual(
        {
          processExited: hasProcessExited(observed.child),
          profileKept: fs.existsSync(userDataDir),
        },
        { processExited: true, profileKept: true }
      );
      assert.ok(thrown instanceof Error);
      assert.equal(thrown.message, SEEDED_LAUNCH_FAILURE_MESSAGE);
      assert.ok(thrown.cause instanceof Error);
      assert.equal(thrown.cause.message, PLAYWRIGHT_CAUSE_MESSAGE);
    } finally {
      fs.rmSync(userDataDir, { recursive: true, force: true });
    }
  });
});

describe("discardPartialLaunch", () => {
  test("reports a failed teardown instead of swallowing it", async () => {
    const teardownError = new Error("close timed out");
    const warnings: unknown[][] = [];
    const originalWarn = console.warn;
    console.warn = (...args: unknown[]) => {
      warnings.push(args);
    };

    try {
      await discardPartialLaunch(() => Promise.reject(teardownError));
    } finally {
      console.warn = originalWarn;
    }

    assert.equal(warnings.length, 1);
    assert.ok(warnings[0]?.includes(teardownError));
  });
});
