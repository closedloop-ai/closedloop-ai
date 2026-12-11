import assert from "node:assert/strict";
import { test } from "vitest";
import { createSyncEgressGateAdapter } from "../src/main/agent-sync/sync-egress-gate-adapter.js";
import type { SyncObservabilityTier } from "../src/shared/contracts.js";
import type { SyncConsentRecord } from "../src/shared/sync-consent.js";
import { TranscriptEgressGate } from "../src/shared/transcript-sync-status-contract.js";

type GateHarness = {
  adapter: ReturnType<typeof createSyncEgressGateAdapter>;
  setTier: (next: SyncObservabilityTier | null) => void;
  setConsentRecord: (next: SyncConsentRecord) => void;
  setSessionOrganizationId: (next: string | null) => void;
};

function createHarness(tier: SyncObservabilityTier | null): GateHarness {
  let currentRecord: SyncConsentRecord = {
    tier,
    organizationId: null,
    bound: false,
  };
  let currentSessionOrganizationId: string | null = null;
  const adapter = createSyncEgressGateAdapter({
    getConsentRecord: () => currentRecord,
    getSessionOrganizationId: () => currentSessionOrganizationId,
  });
  return {
    adapter,
    setTier: (next) => {
      currentRecord = { ...currentRecord, tier: next };
    },
    setConsentRecord: (next) => {
      currentRecord = next;
    },
    setSessionOrganizationId: (next) => {
      currentSessionOrganizationId = next;
    },
  };
}

test("readInputs reads the consent tier live on every evaluation", () => {
  const harness = createHarness("local");

  assert.deepEqual(harness.adapter.readInputs(), { tier: "local" });

  harness.setTier("full");

  assert.deepEqual(harness.adapter.readInputs(), { tier: "full" });
});

test("a later consent change flips the decisions without re-wiring the adapter", () => {
  const harness = createHarness(null);

  assert.equal(harness.adapter.sessionMetadataAllowed(), false);
  assert.equal(harness.adapter.transcriptAllowed(), false);

  harness.setTier("metadata");
  assert.equal(harness.adapter.sessionMetadataAllowed(), true);
  assert.equal(harness.adapter.transcriptAllowed(), false);

  harness.setTier("full");
  assert.equal(harness.adapter.sessionMetadataAllowed(), true);
  assert.equal(harness.adapter.transcriptAllowed(), true);
});

test("transcriptGate and transcriptAllowed answer from the same tier read", () => {
  const harness = createHarness("full");

  assert.equal(harness.adapter.transcriptGate(), TranscriptEgressGate.Allowed);
  assert.equal(harness.adapter.transcriptAllowed(), true);

  harness.setTier("metadata");
  assert.equal(harness.adapter.transcriptGate(), TranscriptEgressGate.Denied);
  assert.equal(harness.adapter.transcriptAllowed(), false);

  harness.setTier(null);
  assert.equal(harness.adapter.transcriptGate(), TranscriptEgressGate.Denied);
  assert.equal(harness.adapter.transcriptAllowed(), false);
});

test("an answer bound to another org does not authorize this one (ISS-5489)", () => {
  const harness = createHarness(null);
  harness.setConsentRecord({
    tier: "full",
    organizationId: "org_acme",
    bound: true,
  });

  harness.setSessionOrganizationId("org_acme");
  assert.equal(harness.adapter.transcriptAllowed(), true);

  harness.setSessionOrganizationId("org_globex");
  assert.equal(harness.adapter.readInputs().tier, null);
  assert.equal(harness.adapter.sessionMetadataAllowed(), false);
  assert.equal(harness.adapter.transcriptAllowed(), false);

  harness.setConsentRecord({
    tier: "metadata",
    organizationId: "org_globex",
    bound: true,
  });
  assert.equal(harness.adapter.sessionMetadataAllowed(), true);
  assert.equal(harness.adapter.transcriptAllowed(), false);
});

test("a pre-binding answer still covers every org", () => {
  const harness = createHarness("full");
  harness.setSessionOrganizationId("org_acme");
  assert.equal(harness.adapter.transcriptAllowed(), true);

  harness.setSessionOrganizationId("org_globex");
  assert.equal(harness.adapter.transcriptAllowed(), true);
});
