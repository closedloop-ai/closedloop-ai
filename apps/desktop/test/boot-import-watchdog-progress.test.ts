import assert from "node:assert/strict";
import { afterEach, test } from "vitest";
import { BootImportLifecycle } from "../src/main/collectors/engine/boot-import-watchdog.js";
import type { IngestProgressTracker } from "../src/main/collectors/engine/collector-manager-ingest-progress.js";
import {
  IMPORT_NO_MOVEMENT_GIVE_UP_MS,
  SANCTIONED_SOURCE_STALL_MS,
} from "../src/shared/historical-import-bounds.js";
import { createTracker } from "./helpers/ingest-progress-fixture.js";
import { nodeTestTimers } from "./support/node-test-fake-timers.js";

const WATCHDOG_WINDOW_MS = 30 * 60_000;
const NINETY_MINUTES_MS = 90 * 60_000;
const STEP_MS = 60_000;
const CODEX_SOURCES = 9211;

const REARM_ADVANCING_RE = /re-arming \(a large first launch is not a wedge\)/;
const GAVE_UP_RE = /the import did not settle/;

type Harness = {
  lifecycle: BootImportLifecycle;
  tracker: IngestProgressTracker;
  lines: string[];
  readonly timeouts: number;
  readonly completes: number;
  readonly retriesExhausted: number;
  elapse(ms: number): void;
};

afterEach(() => {
  nodeTestTimers.reset();
});

function withFakeTimers(body: () => void): void {
  nodeTestTimers.enable(["setTimeout"]);
  body();
}

function createHarness(): Harness {
  const { tracker, clock, lines } = createTracker();
  const state = { timeouts: 0, completes: 0, retriesExhausted: 0 };
  const lifecycle = new BootImportLifecycle({
    timeoutMs: WATCHDOG_WINDOW_MS,
    isStopped: () => false,
    currentGeneration: () => 1,
    isPaused: () => false,
    isAdvancing: () => tracker.hasAdvancingPass(IMPORT_NO_MOVEMENT_GIVE_UP_MS),
    onComplete: () => {
      state.completes += 1;
    },
    onTimeout: () => {
      state.timeouts += 1;
    },
    onRetriesExhausted: () => {
      state.retriesExhausted += 1;
    },
    log: (message) => lines.push(message),
  });
  return {
    lifecycle,
    tracker,
    lines,
    get timeouts() {
      return state.timeouts;
    },
    get completes() {
      return state.completes;
    },
    get retriesExhausted() {
      return state.retriesExhausted;
    },
    elapse(ms) {
      clock.advanceTo(clock.now() + ms);
      nodeTestTimers.tick(ms);
    },
  };
}

test("a large first launch that keeps landing sources never reaches timedOut", () => {
  withFakeTimers(() => {
    const h = createHarness();
    h.tracker.beginPass("codex", CODEX_SOURCES);
    h.lifecycle.arm(1);

    for (let elapsed = 0; elapsed < NINETY_MINUTES_MS; elapsed += STEP_MS) {
      h.elapse(STEP_MS);
      h.tracker.advance("codex", 72, 415);
    }

    assert.equal(
      h.timeouts,
      0,
      "a still-advancing import was reported as a failed one"
    );
    assert.equal(h.lifecycle.isTimedOut(), false);
    const rearms = h.lines.filter((line) => REARM_ADVANCING_RE.test(line));
    assert.equal(
      rearms.length,
      3,
      `expected one re-arm per 30-minute window across 90 minutes: ${JSON.stringify(h.lines)}`
    );
  });
});

test("a harness that lands no source for the whole window still reaches timedOut", () => {
  withFakeTimers(() => {
    const h = createHarness();
    h.tracker.beginPass("codex", CODEX_SOURCES);
    h.lifecycle.arm(1);

    for (let elapsed = 0; elapsed < WATCHDOG_WINDOW_MS; elapsed += STEP_MS) {
      h.elapse(STEP_MS);
    }

    assert.equal(h.timeouts, 1, "a genuinely wedged import must still surface");
    assert.equal(h.lifecycle.isTimedOut(), true);
    assert.ok(h.lines.some((line) => GAVE_UP_RE.test(line)));
    assert.equal(h.completes, 0, "a timeout must not imply completion");
    assert.equal(h.lifecycle.isComplete(), false);
  });
});

test("a source scan frozen before its first pass still reaches timedOut", () => {
  withFakeTimers(() => {
    const h = createHarness();
    h.lifecycle.arm(1);

    h.elapse(WATCHDOG_WINDOW_MS);

    assert.equal(h.timeouts, 1);
    assert.equal(h.lifecycle.isTimedOut(), true);
  });
});

test("a source still inside its sanctioned budget is not yet a wedge", () => {
  withFakeTimers(() => {
    const h = createHarness();
    h.tracker.beginPass("codex", CODEX_SOURCES);
    h.lifecycle.arm(1);

    h.elapse(WATCHDOG_WINDOW_MS - SANCTIONED_SOURCE_STALL_MS);
    h.tracker.advance("codex", 72, 415);
    h.elapse(SANCTIONED_SOURCE_STALL_MS);

    assert.equal(
      h.timeouts,
      0,
      "a source still inside its own sanctioned parse/write budget is not wedged"
    );
    assert.ok(
      h.lines.some((line) => REARM_ADVANCING_RE.test(line)),
      `the watchdog never woke: ${JSON.stringify(h.lines)}`
    );
  });
});

test("a sibling still landing sources cannot mask a wedged harness", () => {
  withFakeTimers(() => {
    const h = createHarness();
    h.tracker.beginPass("codex", CODEX_SOURCES);
    h.tracker.beginPass("claude", 1154);
    h.lifecycle.arm(1);

    for (let elapsed = 0; elapsed < WATCHDOG_WINDOW_MS; elapsed += STEP_MS) {
      h.elapse(STEP_MS);
      h.tracker.advance("codex", 72, 415);
    }

    assert.equal(
      h.timeouts,
      1,
      "a wedged harness must surface even while a sibling keeps advancing"
    );
    assert.equal(h.lifecycle.isTimedOut(), true);
  });
});

test("a re-entry or resume without a completed source is not movement", () => {
  withFakeTimers(() => {
    const h = createHarness();
    h.tracker.beginPass("codex", CODEX_SOURCES);
    h.lifecycle.arm(1);

    for (let elapsed = 0; elapsed < WATCHDOG_WINDOW_MS; elapsed += STEP_MS) {
      h.elapse(STEP_MS);
      h.tracker.beginPass("codex", CODEX_SOURCES);
      h.tracker.noteResumed("codex");
    }

    assert.equal(
      h.timeouts,
      1,
      "re-entry and resume are not a completed source"
    );
    assert.equal(h.lifecycle.isTimedOut(), true);
  });
});
