import assert from "node:assert/strict";
import { test } from "vitest";
import {
  SyncLaneId,
  SyncLaneStallKind,
} from "../src/shared/sync-burndown-contract.js";
import { buildHarness, emptySample } from "./sync-burndown-reporter-harness.js";

test("ISS-14818 a transcript lane making no progress reaches the existing monitored stall sink", async () => {
  const sample = emptySample();
  sample.transcript.inFlightFiles = 1;
  sample.transcript.bytesRemaining = 500;
  sample.transcript.oldestInFlightUpdatedAtIso = "2026-08-09T14:20:15.000Z";
  const harness = buildHarness({ sample });
  harness.reporter.start();
  for (let pass = 0; pass < 4; pass += 1) {
    await harness.reporter.sampleOnce();
  }
  harness.reporter.stop();
  const stalls = harness.stalls.filter(
    (stall) => stall.lane === SyncLaneId.TranscriptArchive
  );
  assert.equal(stalls.length, 1);
  assert.equal(stalls[0]?.kind, SyncLaneStallKind.NoProgress);
  assert.equal(stalls[0]?.itemsRemaining, 1);
});
