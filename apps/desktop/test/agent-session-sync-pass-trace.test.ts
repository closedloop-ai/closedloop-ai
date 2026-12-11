import assert from "node:assert/strict";
import { test } from "vitest";
import {
  isSlowSyncPass,
  SYNC_PASS_TRACE_SLOW_TOTAL_MS,
  SyncPassOutcome,
  type SyncPassTraceSample,
  SyncPassTrigger,
} from "../src/main/agent-sync/agent-session-sync-pass-trace.js";

function sampleWithStageGaps(gaps: {
  firedToAdmittedMs: number;
  admittedToStartedMs: number;
  startedToCompletedMs: number;
}): SyncPassTraceSample {
  const admittedAtMs = gaps.firedToAdmittedMs;
  const startedAtMs = admittedAtMs + gaps.admittedToStartedMs;
  return {
    trigger: SyncPassTrigger.Poll,
    firedAtMs: 0,
    admittedAtMs,
    startedAtMs,
    completedAtMs: startedAtMs + gaps.startedToCompletedMs,
    outcome: SyncPassOutcome.Idle,
  };
}

test("ISS-6214: stage gaps that individually stay under the threshold are slow once they TOTAL past it", () => {
  assert.equal(
    isSlowSyncPass(
      sampleWithStageGaps({
        firedToAdmittedMs: 4000,
        admittedToStartedMs: 4000,
        startedToCompletedMs: 4000,
      })
    ),
    true
  );
});

test("ISS-6214: a pass whose stage gaps total under the threshold is not slow", () => {
  assert.equal(
    isSlowSyncPass(
      sampleWithStageGaps({
        firedToAdmittedMs: 3000,
        admittedToStartedMs: 3000,
        startedToCompletedMs: 3000,
      })
    ),
    false
  );
});

test("ISS-6214: the threshold is inclusive at exactly the named total", () => {
  assert.equal(SYNC_PASS_TRACE_SLOW_TOTAL_MS, 10_000);
  assert.equal(
    isSlowSyncPass(
      sampleWithStageGaps({
        firedToAdmittedMs: 10_000,
        admittedToStartedMs: 0,
        startedToCompletedMs: 0,
      })
    ),
    true
  );
});

test("ISS-6214: a pass abandoned before `started` still measures fired→completed", () => {
  assert.equal(
    isSlowSyncPass({
      trigger: SyncPassTrigger.WorkArrival,
      firedAtMs: 0,
      admittedAtMs: 11_000,
      startedAtMs: null,
      completedAtMs: 12_000,
      outcome: SyncPassOutcome.Abandoned,
    }),
    true
  );
});
