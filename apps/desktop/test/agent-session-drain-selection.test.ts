import assert from "node:assert/strict";
import { AgentSessionSyncMode } from "@repo/api/src/types/agent-session";
import { test } from "vitest";
import {
  advanceIncrementalPassCount,
  type DrainSelectionInput,
  selectDrainCandidates,
} from "../src/main/agent-sync/agent-session-drain-selection.js";
import { MAX_CONSECUTIVE_INCREMENTAL_PASSES } from "../src/main/agent-sync/agent-session-sync-limits.js";

const NOW_MS = 1_770_000_000_000;

function pickReadyFrom(
  readyIds: readonly string[]
): DrainSelectionInput["pickReady"] {
  const ready = new Set(readyIds);
  return (queue, limit) => queue.filter((id) => ready.has(id)).slice(0, limit);
}

function selection(overrides: Partial<DrainSelectionInput>) {
  return selectDrainCandidates({
    nowMs: NOW_MS,
    incrementalQueue: [],
    backfillQueue: [],
    lastIncrementalBatchAttemptedAtMs: NOW_MS - 600_000,
    consecutiveIncrementalPasses: 0,
    pickReady: pickReadyFrom([]),
    validationBisectIds: new Set<string>(),
    ...overrides,
  });
}

test("ISS-6166: a RESERVED tick whose backfill is entirely in backoff hands the tick back to incremental", () => {
  const result = selection({
    incrementalQueue: ["inc-1", "inc-2"],
    backfillQueue: ["back-1", "back-2"],
    consecutiveIncrementalPasses: MAX_CONSECUTIVE_INCREMENTAL_PASSES,
    pickReady: pickReadyFrom(["inc-1", "inc-2"]),
  });

  assert.equal(
    result.syncMode,
    AgentSessionSyncMode.Incremental,
    "the unspent reservation was handed back to the ready incremental lane"
  );
  assert.deepEqual(result.candidateIds, ["inc-1", "inc-2"]);
  assert.equal(result.incrementalAttemptedAtMs, NOW_MS);
});

test("ISS-6166: a RESERVED tick spends the reservation when its backfill IS ready", () => {
  const result = selection({
    incrementalQueue: ["inc-1"],
    backfillQueue: ["back-1"],
    consecutiveIncrementalPasses: MAX_CONSECUTIVE_INCREMENTAL_PASSES,
    pickReady: pickReadyFrom(["inc-1", "back-1"]),
  });

  assert.equal(result.syncMode, AgentSessionSyncMode.Backfill);
  assert.deepEqual(result.candidateIds, ["back-1"]);
  assert.equal(result.incrementalAttemptedAtMs, null);
});

test("ISS-6166: an UNRESERVED tick still prefers a ready incremental batch", () => {
  const result = selection({
    incrementalQueue: ["inc-1"],
    backfillQueue: ["back-1"],
    consecutiveIncrementalPasses: MAX_CONSECUTIVE_INCREMENTAL_PASSES - 1,
    pickReady: pickReadyFrom(["inc-1", "back-1"]),
  });

  assert.equal(result.syncMode, AgentSessionSyncMode.Incremental);
  assert.deepEqual(result.candidateIds, ["inc-1"]);
});

test("FEA-1461: an UNRESERVED tick falls through to backfill when every incremental row is in backoff", () => {
  const result = selection({
    incrementalQueue: ["inc-1"],
    backfillQueue: ["back-1"],
    consecutiveIncrementalPasses: 0,
    pickReady: pickReadyFrom(["back-1"]),
  });

  assert.equal(result.syncMode, AgentSessionSyncMode.Backfill);
  assert.deepEqual(result.candidateIds, ["back-1"]);
});

test("ISS-6166: a tick where NEITHER lane is ready selects nothing and leaves the stamp alone", () => {
  const result = selection({
    incrementalQueue: ["inc-1"],
    backfillQueue: ["back-1"],
    consecutiveIncrementalPasses: MAX_CONSECUTIVE_INCREMENTAL_PASSES,
    pickReady: pickReadyFrom([]),
  });

  assert.equal(result.syncMode, null);
  assert.deepEqual(result.candidateIds, []);
  assert.equal(result.incrementalAttemptedAtMs, null);
});

test("ISS-6166: an EMPTY backfill queue never reserves, so the policy is inert once history has drained", () => {
  const result = selection({
    incrementalQueue: ["inc-1"],
    backfillQueue: [],
    consecutiveIncrementalPasses: MAX_CONSECUTIVE_INCREMENTAL_PASSES * 10,
    pickReady: pickReadyFrom(["inc-1"]),
  });

  assert.equal(result.syncMode, AgentSessionSyncMode.Incremental);
  assert.deepEqual(result.candidateIds, ["inc-1"]);
});

test("ISS-6166: the pass counter advances on incremental, resets on backfill, and holds on an idle tick", () => {
  assert.equal(
    advanceIncrementalPassCount(2, AgentSessionSyncMode.Incremental),
    3
  );
  assert.equal(
    advanceIncrementalPassCount(9, AgentSessionSyncMode.Backfill),
    0
  );
  assert.equal(advanceIncrementalPassCount(9, null), 9);
});
