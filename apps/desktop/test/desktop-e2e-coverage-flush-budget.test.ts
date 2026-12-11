import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, test } from "vitest";
import {
  judgedFromDisk,
  type PreloadRun,
  runPreload,
} from "./desktop-e2e-coverage-preload-stub.test-fixtures.js";
import {
  COVERAGE_MAIN_TAKE_CAP_MS,
  COVERAGE_TAKE_CAP_MAX_MS,
  instrumentCoverageApp,
  prepareCoverageLaunch,
} from "./e2e/helpers/desktop-e2e-coverage.js";
import { readLaunchLedger } from "./e2e/helpers/desktop-e2e-coverage-ledger-events.js";
import { launchTimings } from "./e2e/helpers/desktop-e2e-coverage-ledger-summary.js";

const TAKE_BASE_CAP_MS = 1500;
const TAKE_CAP_PER_DEAD_DOCUMENT_MS = 60;
const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(tmpdir(), "desktop-e2e-flush-budget-"));
  dirs.push(dir);
  return dir;
}

function line(run: PreloadRun, ev: string): Record<string, unknown> {
  const found = run.lines.find((l) => l.ev === ev);
  if (found === undefined) {
    throw new Error(`the preload logged no ${ev} line`);
  }
  return found;
}

describe("the preload's flush runs under the planned budget", () => {
  test("a webContents that gained dead documents after the plan does not raise the budget; both are logged", () => {
    const run = runPreload(tempDir(), {
      windows: [{ id: 1, navigations: 1 }],
      flushes: 1,
      navigateBetweenPlanAndFlush: [{ id: 1, times: 20 }],
    });
    const planned = COVERAGE_MAIN_TAKE_CAP_MS + TAKE_BASE_CAP_MS;
    assert.equal(line(run, "flush_plan").budgetMs, planned);
    const begin = line(run, "flush_begin");
    assert.equal(begin.budgetMs, planned, "the budget used is the planned one");
    assert.equal(begin.plannedMs, planned);
    assert.equal(
      begin.currentMs,
      COVERAGE_MAIN_TAKE_CAP_MS +
        TAKE_BASE_CAP_MS +
        20 * TAKE_CAP_PER_DEAD_DOCUMENT_MS,
      "the budget the state at the flush would give is logged beside it"
    );
    assert.ok(
      Number(line(run, "take_issued").capMs) <= planned,
      "the take's cap fits inside the planned budget"
    );
  });

  test("a slow main take shortens the renderer take's cap by what it spent, in the log and the record's timings", () => {
    const mainTakeMs = 2600;
    const run = runPreload(tempDir(), {
      windows: [{ id: 1, navigations: 1, live: true }],
      flushes: 1,
      mainTakeMs,
    });
    const budget = COVERAGE_MAIN_TAKE_CAP_MS + TAKE_BASE_CAP_MS;
    assert.equal(line(run, "flush_begin").budgetMs, budget);
    assert.equal(line(run, "main_take").tookMs, mainTakeMs);
    assert.equal(line(run, "take_issued").capMs, budget - mainTakeMs);
    line(run, "take_result");
    const ledger = readLaunchLedger(run.launchDir);
    assert.ok(ledger.events);
    const timings = launchTimings(
      ledger.events,
      ledger.flush?.budgetMs ?? null
    );
    assert.equal(timings.mainTakeMs, mainTakeMs);
    assert.equal(timings.takes[0]?.capMs, budget - mainTakeMs);
    assert.equal(timings.flushBudgetMs, budget);
    assert.equal(judgedFromDisk(run.launchDir)?.documents[0]?.reason, null);
  });

  test("a main take that spends the whole budget lists the renderer take as a timeout without sending it", () => {
    const run = runPreload(tempDir(), {
      windows: [{ id: 1, navigations: 1, live: true }],
      flushes: 1,
      mainTakeMs: COVERAGE_MAIN_TAKE_CAP_MS + TAKE_BASE_CAP_MS + 100,
    });
    assert.equal(line(run, "take_issued").capMs, 0);
    assert.equal(line(run, "take_timeout").capMs, 0);
    assert.deepEqual(
      run.driver.takeCommands.filter((t) => t.duringFlush),
      [],
      "no take was sent"
    );
    assert.equal(
      judgedFromDisk(run.launchDir)?.documents[0]?.reason,
      "take_timeout"
    );
  });
});

describe("the close wrapper and the preload agree on the budget", () => {
  class PlanningApp extends EventEmitter {
    readonly flushArgs: unknown[] = [];
    private planned = false;
    private readonly planMs: number;
    constructor(planMs: number) {
      super();
      this.planMs = planMs;
    }
    evaluate(_fn: unknown, arg?: unknown): Promise<unknown> {
      if (!this.planned) {
        this.planned = true;
        return Promise.resolve({ budgetMs: this.planMs });
      }
      this.flushArgs.push(arg);
      return Promise.resolve({ mainTakeFile: null });
    }
    close(): Promise<void> {
      this.emit("close");
      return Promise.resolve();
    }
  }

  for (const [planMs, handed] of [
    [4200, 4200],
    [99_999, COVERAGE_MAIN_TAKE_CAP_MS + COVERAGE_TAKE_CAP_MAX_MS],
    [Number.NaN, COVERAGE_MAIN_TAKE_CAP_MS + COVERAGE_TAKE_CAP_MAX_MS],
    [-5, COVERAGE_MAIN_TAKE_CAP_MS + COVERAGE_TAKE_CAP_MAX_MS],
  ] as const) {
    test(`a plan of ${planMs} ms hands the flush the ${handed} ms it waits for`, async () => {
      const app = new PlanningApp(planMs);
      const { launch } = prepareCoverageLaunch({ args: [] }, tempDir(), null);
      instrumentCoverageApp(app, launch);
      await app.close();
      assert.deepEqual(app.flushArgs, [handed]);
    });
  }

  test("the wrapper's main take cap is the preload's: a flush with nothing to take plans exactly it", () => {
    const run = runPreload(tempDir(), { windows: [], flushes: 1 });
    assert.equal(line(run, "flush_plan").budgetMs, COVERAGE_MAIN_TAKE_CAP_MS);
  });

  test("the wrapper's largest take cap is the preload's: a webContents past it plans main's cap plus exactly it", () => {
    const run = runPreload(tempDir(), {
      windows: [{ id: 1, navigations: 120 }],
      flushes: 1,
    });
    assert.equal(
      line(run, "flush_plan").budgetMs,
      COVERAGE_MAIN_TAKE_CAP_MS + COVERAGE_TAKE_CAP_MAX_MS
    );
  });
});
