import assert from "node:assert/strict";
import { describe, test } from "vitest";
import { createEmptyDataRevisionRebuildSummary } from "../src/main/collectors/engine/data-revision-rebuild-summary.js";
import { mergeDataRevisionRebuildSummaries } from "../src/main/collectors/engine/data-revision-rebuild-summary-merge.js";

function attempt(
  overrides: Partial<ReturnType<typeof createEmptyDataRevisionRebuildSummary>>
) {
  return { ...createEmptyDataRevisionRebuildSummary(), ...overrides };
}

describe("mergeDataRevisionRebuildSummaries", () => {
  test("committed work ACCUMULATES across attempts", () => {
    const merged = mergeDataRevisionRebuildSummaries([
      attempt({ rebuilt: 2, deleted: 1, changedSessionIds: ["a"] }),
      attempt({ rebuilt: 3, deleted: 1, changedSessionIds: ["b"] }),
    ]);
    assert.equal(merged.rebuilt, 5);
    assert.equal(merged.deleted, 2);
    assert.deepEqual(merged.changedSessionIds.sort(), ["a", "b"]);
  });

  test("observation counters take the LAST attempt's view, not a sum", () => {
    const merged = mergeDataRevisionRebuildSummaries([
      attempt({ staleTotal: 10, skippedActive: 4, raceSkipped: 2 }),
      attempt({ staleTotal: 6, skippedActive: 1, raceSkipped: 0 }),
    ]);
    assert.equal(merged.staleTotal, 6);
    assert.equal(merged.skippedActive, 1);
    assert.equal(merged.raceSkipped, 0);
  });

  test("ISS-8601: wedgedActiveAdmitted survives the fold as the last attempt's view", () => {
    const merged = mergeDataRevisionRebuildSummaries([
      attempt({ wedgedActiveAdmitted: 5 }),
      attempt({ wedgedActiveAdmitted: 2 }),
    ]);
    assert.equal(merged.wedgedActiveAdmitted, 2);
  });

  test("ISS-14772: owedLiveCapture and nextLiveCaptureAdmissionAtMs survive the fold as the last attempt's view", () => {
    const merged = mergeDataRevisionRebuildSummaries([
      attempt({ owedLiveCapture: 3, nextLiveCaptureAdmissionAtMs: 1000 }),
      attempt({ owedLiveCapture: 1, nextLiveCaptureAdmissionAtMs: 2000 }),
    ]);
    assert.equal(merged.owedLiveCapture, 1);
    assert.equal(merged.nextLiveCaptureAdmissionAtMs, 2000);

    const unreadable = mergeDataRevisionRebuildSummaries([
      attempt({ owedLiveCapture: 2, nextLiveCaptureAdmissionAtMs: 1000 }),
      attempt({ owedLiveCapture: 2, nextLiveCaptureAdmissionAtMs: null }),
    ]);
    assert.equal(unreadable.nextLiveCaptureAdmissionAtMs, null);
  });

  test("an empty attempt list yields the zero summary", () => {
    const merged = mergeDataRevisionRebuildSummaries([]);
    assert.deepEqual(merged, createEmptyDataRevisionRebuildSummary());
  });

  test("storageReset is sticky once any attempt saw it", () => {
    const merged = mergeDataRevisionRebuildSummaries([
      attempt({ storageReset: true }),
      attempt({ storageReset: false }),
    ]);
    assert.equal(merged.storageReset, true);
  });
});
