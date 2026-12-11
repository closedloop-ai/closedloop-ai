import assert from "node:assert/strict";
import type { ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import type { ElectronApplication } from "@playwright/test";
import { afterEach, beforeEach, describe, test, vi } from "vitest";
import { closeElectronApp } from "./e2e/helpers/desktop-app";
import { DESKTOP_E2E_COVERAGE_FLUSH_BUDGET_MS } from "./e2e/helpers/desktop-e2e-coverage";
import {
  DESKTOP_E2E_COVERAGE_DIR_ENV,
  harnessCloseTimeoutMs,
  launchElectronOrExplain,
} from "./e2e/helpers/electron-launch-attribution";

const BASE_CLOSE_MS = 5000;
const STUB_LAUNCH_OPTIONS = { args: [fileURLToPath(import.meta.url)] };
const original = process.env[DESKTOP_E2E_COVERAGE_DIR_ENV];
let coverageDir = "";

type FakeChild = EventEmitter &
  Pick<ChildProcess, "kill"> & {
    exitCode: number | null;
    signalCode: NodeJS.Signals | null;
  };

beforeEach(() => {
  Reflect.deleteProperty(process.env, DESKTOP_E2E_COVERAGE_DIR_ENV);
  coverageDir = fs.mkdtempSync(`${tmpdir()}/desktop-e2e-close-budget-`);
});

afterEach(() => {
  vi.useRealTimers();
  if (original === undefined) {
    Reflect.deleteProperty(process.env, DESKTOP_E2E_COVERAGE_DIR_ENV);
  } else {
    process.env[DESKTOP_E2E_COVERAGE_DIR_ENV] = original;
  }
  fs.rmSync(coverageDir, { recursive: true, force: true });
});

function slowApp(quitMs: number): {
  app: ElectronApplication;
  child: FakeChild;
} {
  const child = new EventEmitter() as FakeChild;
  child.exitCode = null;
  child.signalCode = null;
  child.kill = () => {
    child.signalCode = "SIGKILL";
    child.emit("exit", null, "SIGKILL");
    return true;
  };
  let evaluations = 0;
  const app = {
    on: () => app,
    evaluate: () => {
      evaluations += 1;
      return evaluations === 1
        ? Promise.resolve({ budgetMs: 8000 })
        : new Promise(() => undefined);
    },
    close: () =>
      new Promise<void>((resolve) => {
        setTimeout(() => {
          if (child.signalCode === null) {
            child.exitCode = 0;
            child.emit("exit", 0, null);
          }
          resolve();
        }, quitMs);
      }),
  };
  return { app: app as unknown as ElectronApplication, child };
}

async function launch(app: ElectronApplication): Promise<ElectronApplication> {
  return await launchElectronOrExplain(STUB_LAUNCH_OPTIONS, () =>
    Promise.resolve(app)
  );
}

describe("the harness close timeout and the coverage flush", () => {
  test("off: an app keeps the base close timeout exactly", async () => {
    const { app } = slowApp(0);
    assert.equal(
      harnessCloseTimeoutMs(await launch(app), BASE_CLOSE_MS),
      BASE_CLOSE_MS
    );
  });

  test("on: an instrumented app gets the base timeout plus the flush budget", async () => {
    process.env[DESKTOP_E2E_COVERAGE_DIR_ENV] = coverageDir;
    const { app } = slowApp(0);
    assert.equal(
      harnessCloseTimeoutMs(await launch(app), BASE_CLOSE_MS),
      BASE_CLOSE_MS + DESKTOP_E2E_COVERAGE_FLUSH_BUDGET_MS
    );
  });

  test("on: a flush at its cap still leaves the app's quit nearly the full base timeout before any kill", async () => {
    process.env[DESKTOP_E2E_COVERAGE_DIR_ENV] = coverageDir;
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    try {
      const { app, child } = slowApp(BASE_CLOSE_MS - 100);
      const instrumented = await launch(app);
      const closing = closeElectronApp(
        instrumented,
        child as ChildProcess,
        undefined
      );
      await vi.advanceTimersByTimeAsync(
        DESKTOP_E2E_COVERAGE_FLUSH_BUDGET_MS + BASE_CLOSE_MS
      );
      await closing;
      assert.equal(
        child.signalCode,
        null,
        "the app was killed during its own quit"
      );
      assert.equal(child.exitCode, 0);
      assert.ok(
        log.mock.calls.some(([line]) =>
          String(line).includes("flush cap hit: flushing coverage")
        ),
        "a capped flush step logs one line"
      );
    } finally {
      log.mockRestore();
    }
  });

  test("off: the same slow quit past the base timeout is killed, as before", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { app, child } = slowApp(BASE_CLOSE_MS + 1000);
    const closing = closeElectronApp(
      await launch(app),
      child as ChildProcess,
      undefined
    );
    await vi.advanceTimersByTimeAsync(BASE_CLOSE_MS + 2000);
    await closing;
    assert.equal(child.signalCode, "SIGKILL");
  });
});
