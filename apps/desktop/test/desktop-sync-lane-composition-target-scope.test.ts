import assert from "node:assert/strict";
import { test } from "vitest";
import { identityBoundTranscriptComputeTargetId } from "../src/main/agent-sync/desktop-sync-lane-composition.js";
import { fakeDesktopSyncLaneDeps } from "./fake-desktop-sync-lane-deps.js";

test("ISS-8768: online and identity-bound targets agree — resolves the live target, same as before this fix", () => {
  const deps = fakeDesktopSyncLaneDeps({
    getTranscriptComputeTargetId: () => "ct-1",
    getSyncComputeTargetId: () => "ct-1",
  });

  assert.equal(identityBoundTranscriptComputeTargetId(deps), "ct-1");
});

test("ISS-8768 (whitlockk review): an account switch leaves the raw online target naming the OLD account — must resolve unmeasured, not the stale target", () => {
  const deps = fakeDesktopSyncLaneDeps({
    getTranscriptComputeTargetId: () => "ct-old-account",
    getSyncComputeTargetId: () => null,
  });

  assert.equal(
    identityBoundTranscriptComputeTargetId(deps),
    null,
    "a target the identity-bound resolver refuses must never be used to measure a backlog"
  );
});

test("ISS-8768: offline or mid-flap — unmeasured, unchanged from before this fix", () => {
  const deps = fakeDesktopSyncLaneDeps({
    getTranscriptComputeTargetId: () => null,
    getSyncComputeTargetId: () => "ct-1-retained",
  });

  assert.equal(
    identityBoundTranscriptComputeTargetId(deps),
    null,
    "the strict-online getter going null during a flap must still leave this unmeasured, not measured against the retained id"
  );
});
