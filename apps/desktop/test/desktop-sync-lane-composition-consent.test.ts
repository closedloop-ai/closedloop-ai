import assert from "node:assert/strict";
import { DataSyncLevel } from "@repo/api/src/types/data-sync-level";
import { test } from "vitest";
import { laneDeliveryConsented } from "../src/main/agent-sync/desktop-sync-lane-composition.js";
import { SyncLaneId } from "../src/shared/sync-burndown-contract.js";
import { fakeDesktopSyncLaneDeps } from "./fake-desktop-sync-lane-deps.js";

test("ISS-8768: a metadata-tier machine is consented for session metadata but NOT transcripts", () => {
  const deps = fakeDesktopSyncLaneDeps({
    isSessionMetadataSyncTierAllowed: () => true,
    getDataSyncLevel: () => DataSyncLevel.Metadata,
  });

  assert.equal(
    laneDeliveryConsented(SyncLaneId.SessionMetadata, deps),
    true,
    "metadata tier permits the session-metadata lane"
  );
  assert.equal(
    laneDeliveryConsented(SyncLaneId.TranscriptArchive, deps),
    false,
    "metadata tier deliberately keeps transcripts local — this must never read as consent"
  );
});

test("ISS-8768: a full-tier machine is consented for both session metadata and transcripts", () => {
  const deps = fakeDesktopSyncLaneDeps({
    isSessionMetadataSyncTierAllowed: () => true,
    getDataSyncLevel: () => DataSyncLevel.Full,
  });

  assert.equal(laneDeliveryConsented(SyncLaneId.SessionMetadata, deps), true);
  assert.equal(laneDeliveryConsented(SyncLaneId.TranscriptArchive, deps), true);
});

test("component INVENTORY is delivery-enabled even when the session-metadata tier is explicitly withheld", () => {
  const deps = fakeDesktopSyncLaneDeps({
    isSessionMetadataSyncTierAllowed: () => false,
    hasSyncObservabilityTierBeenSet: () => true,
  });

  assert.equal(
    laneDeliveryConsented(SyncLaneId.ComponentInventory, deps),
    true
  );
});

test("the invocation-part lane is NOT carved out of session-metadata consent", () => {
  const deps = fakeDesktopSyncLaneDeps({
    isSessionMetadataSyncTierAllowed: () => false,
    hasSyncObservabilityTierBeenSet: () => true,
  });

  assert.equal(laneDeliveryConsented(SyncLaneId.InvocationParts, deps), false);
});

test("ISS-8768: session-metadata tier denial (an explicit present tier) withholds consent for every axis it gates", () => {
  const deps = fakeDesktopSyncLaneDeps({
    isSessionMetadataSyncTierAllowed: () => false,
    hasSyncObservabilityTierBeenSet: () => true,
    getDataSyncLevel: () => DataSyncLevel.Full,
  });

  assert.equal(laneDeliveryConsented(SyncLaneId.SessionMetadata, deps), false);
  assert.equal(
    laneDeliveryConsented(SyncLaneId.TranscriptArchive, deps),
    false,
    "the outer session-metadata gate is ANDed into the transcript answer too"
  );
});

test("ISS-8768: a never-asked machine (tier key ABSENT) reads as consented — the detector must fire on it", () => {
  const deps = fakeDesktopSyncLaneDeps({
    isSessionMetadataSyncTierAllowed: () => false,
    hasSyncObservabilityTierBeenSet: () => false,
    getDataSyncLevel: () => DataSyncLevel.Full,
  });

  assert.equal(
    laneDeliveryConsented(SyncLaneId.SessionMetadata, deps),
    true,
    "never having been asked must not read as a refusal — this is the machine the ticket exists for"
  );
  assert.equal(laneDeliveryConsented(SyncLaneId.TranscriptArchive, deps), true);
});

test("ISS-8768: a present-but-null tier (an explicit 'not yet') stays silent — same inputs otherwise as the ABSENT case above", () => {
  const deps = fakeDesktopSyncLaneDeps({
    isSessionMetadataSyncTierAllowed: () => false,
    hasSyncObservabilityTierBeenSet: () => true,
    getDataSyncLevel: () => DataSyncLevel.Full,
  });

  assert.equal(
    laneDeliveryConsented(SyncLaneId.SessionMetadata, deps),
    false,
    "an explicit 'not yet' is an authoritative choice the detector must respect, not override"
  );
  assert.equal(
    laneDeliveryConsented(SyncLaneId.TranscriptArchive, deps),
    false
  );
});
