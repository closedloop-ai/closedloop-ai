import assert from "node:assert/strict";
import { test } from "vitest";
import {
  importNeverSettledMessage,
  PerfFailureReason,
  resolveSettleAtMs,
  SurfaceWaitBlocker,
  surfaceWaitFailureMessage,
} from "./perf/helpers/import-lane.js";

const SURFACE_WAIT_MS = 120_000;
const OBSERVATION_MS = 1_920_000;
const WINDOW_STARTED_AT_MS = 2519;

test("ISS-7287: a surface-wait failure and an import timeout carry disjoint reasons", () => {
  const surfaceWait = surfaceWaitFailureMessage({}, SURFACE_WAIT_MS);
  const importTimeout = importNeverSettledMessage({
    observedMs: OBSERVATION_MS,
    countStillChanging: true,
    bootImportEnded: false,
  });

  assert.ok(surfaceWait.includes(PerfFailureReason.SurfaceNeverRendered));
  assert.ok(!surfaceWait.includes(PerfFailureReason.ImportNeverSettled));
  assert.ok(importTimeout.includes(PerfFailureReason.ImportNeverSettled));
  assert.ok(!importTimeout.includes(PerfFailureReason.SurfaceNeverRendered));
});

test("ISS-7287: an unrecognized screen is reported with what was actually on it", () => {
  const message = surfaceWaitFailureMessage(
    { headings: ["Something went wrong", "Reload"] },
    SURFACE_WAIT_MS
  );

  assert.ok(message.includes(SurfaceWaitBlocker.Unrecognized));
  assert.ok(message.includes("Something went wrong"));
  assert.ok(message.includes("Reload"));
});

test("ISS-7286: a count that never moved is not timed from the poll that first saw it", () => {
  assert.equal(
    resolveSettleAtMs({
      stableWindowStartedAtMs: WINDOW_STARTED_AT_MS,
      firstCountChangeAtMs: null,
      observedAtMs: OBSERVATION_MS,
    }),
    OBSERVATION_MS
  );
  assert.equal(
    resolveSettleAtMs({
      stableWindowStartedAtMs: WINDOW_STARTED_AT_MS,
      firstCountChangeAtMs: 1000,
      observedAtMs: OBSERVATION_MS,
    }),
    WINDOW_STARTED_AT_MS
  );
});

test("ISS-7286: a steady count with no terminal lifecycle does not blame the importer", () => {
  const stalledLifecycle = importNeverSettledMessage({
    observedMs: OBSERVATION_MS,
    countStillChanging: false,
    bootImportEnded: false,
  });
  assert.ok(
    stalledLifecycle.includes(PerfFailureReason.LifecycleNeverTerminal)
  );
  assert.ok(!stalledLifecycle.includes(PerfFailureReason.ImportNeverSettled));

  const stillChanging = importNeverSettledMessage({
    observedMs: OBSERVATION_MS,
    countStillChanging: true,
    bootImportEnded: false,
  });
  assert.ok(stillChanging.includes(PerfFailureReason.ImportNeverSettled));
  assert.ok(!stillChanging.includes(PerfFailureReason.LifecycleNeverTerminal));
});
