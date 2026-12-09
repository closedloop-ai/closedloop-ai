import assert from "node:assert/strict";
import { test } from "vitest";
import { transcriptSyncLaneAbsentStatus } from "../src/main/transcript-sync/transcript-sync-lane-absent-status.js";
import { resolveTranscriptNeverExpected } from "../src/renderer/shared-agent-sessions/transcript-never-expected.js";
import type { SyncConsentRecord } from "../src/shared/sync-consent.js";
import { TranscriptEgressGate } from "../src/shared/transcript-sync-status-contract.js";

const THIS_DEVICE = "compute-target-this";
const OTHER_DEVICE = "compute-target-other";
const ORG = "org-1";

function metadataConsent(): SyncConsentRecord {
  return { tier: "metadata", bound: true, organizationId: ORG };
}

function neverExpectedOnLanelessMachine(
  deviceComputeTargetId: string | null,
  sessionComputeTargetId: string | null
): boolean {
  const snapshot = transcriptSyncLaneAbsentStatus(deviceComputeTargetId);
  return resolveTranscriptNeverExpected({
    consentResolved: true,
    consentRecord: metadataConsent(),
    organizationId: ORG,
    deviceComputeTargetId: snapshot.computeTargetId,
    sessionComputeTargetId,
  });
}

test("ISS-7516: a metadata-tier machine with no lane still reaches the never-expected verdict for its OWN session", () => {
  assert.equal(neverExpectedOnLanelessMachine(THIS_DEVICE, THIS_DEVICE), true);
});

test("ISS-7516: the no-lane snapshot carries identity without claiming a healthy lane", () => {
  const snapshot = transcriptSyncLaneAbsentStatus(THIS_DEVICE);
  assert.equal(snapshot.computeTargetId, THIS_DEVICE);
  assert.equal(snapshot.enabled, false);
  assert.equal(snapshot.online, false);
  assert.equal(snapshot.tierGate, TranscriptEgressGate.Denied);
  assert.equal(snapshot.storeReady, false);
});

test("ISS-7516: a laneless machine still withholds the claim for another machine's session", () => {
  assert.equal(
    neverExpectedOnLanelessMachine(THIS_DEVICE, OTHER_DEVICE),
    false
  );
});

test("ISS-7516: an unknown identity stays 'cannot attribute', never an assumed match", () => {
  assert.equal(neverExpectedOnLanelessMachine(null, THIS_DEVICE), false);
  assert.equal(transcriptSyncLaneAbsentStatus(null).computeTargetId, null);
});
