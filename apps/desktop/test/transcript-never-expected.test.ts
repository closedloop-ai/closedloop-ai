import assert from "node:assert/strict";
import { test } from "vitest";
import { transcriptEgressGate } from "../src/main/agent-sync/sync-egress-gate.js";
import {
  resolveTranscriptNeverExpected,
  type TranscriptNeverExpectedInput,
} from "../src/renderer/shared-agent-sessions/transcript-never-expected.js";
import type { SyncConsentRecord } from "../src/shared/sync-consent.js";
import { syncTierExcludesTranscripts } from "../src/shared/sync-observability-tier.js";
import { TranscriptEgressGate } from "../src/shared/transcript-sync-status-contract.js";

const THIS_DEVICE = "compute-target-this";
const OTHER_DEVICE = "compute-target-other";
const ORG = "org-1";

function record(overrides: Partial<SyncConsentRecord> = {}): SyncConsentRecord {
  return {
    tier: "metadata",
    bound: true,
    organizationId: ORG,
    ...overrides,
  };
}

function neverExpected(
  overrides: Partial<TranscriptNeverExpectedInput> = {}
): boolean {
  return resolveTranscriptNeverExpected({
    consentResolved: true,
    consentRecord: record(),
    organizationId: ORG,
    deviceComputeTargetId: THIS_DEVICE,
    sessionComputeTargetId: THIS_DEVICE,
    ...overrides,
  });
}

test("ISS-7516: only an explicit transcript-excluding tier is a settled exclusion", () => {
  assert.equal(syncTierExcludesTranscripts("metadata"), true);
  assert.equal(syncTierExcludesTranscripts("local"), true);
  assert.equal(syncTierExcludesTranscripts("full"), false);
  assert.equal(syncTierExcludesTranscripts(null), false);
});

test("ISS-7516: the display predicate and the egress gate diverge only on the unconsented device", () => {
  assert.equal(syncTierExcludesTranscripts("metadata"), true);
  assert.equal(
    transcriptEgressGate({ tier: "metadata" }),
    TranscriptEgressGate.Denied
  );
  assert.equal(syncTierExcludesTranscripts(null), false);
  assert.equal(
    transcriptEgressGate({ tier: null }),
    TranscriptEgressGate.Denied
  );
  assert.equal(
    transcriptEgressGate({ tier: "full" }),
    TranscriptEgressGate.Allowed
  );
});

test("ISS-7516: claims the settled absence for a session recorded on this machine", () => {
  assert.equal(neverExpected(), true);
});

test("ISS-7516: withholds the claim for a session recorded on another machine", () => {
  assert.equal(neverExpected({ sessionComputeTargetId: OTHER_DEVICE }), false);
});

test("ISS-7516: withholds the claim when either identity is unknown", () => {
  assert.equal(neverExpected({ deviceComputeTargetId: null }), false);
  assert.equal(neverExpected({ sessionComputeTargetId: null }), false);
  assert.equal(
    neverExpected({
      deviceComputeTargetId: null,
      sessionComputeTargetId: null,
    }),
    false
  );
});

test("ISS-7516: withholds the claim until the consent read has settled", () => {
  assert.equal(neverExpected({ consentResolved: false }), false);
  assert.equal(neverExpected({ consentRecord: null }), false);
});

test("ISS-7516: withholds the claim when the answer was bound to another org", () => {
  assert.equal(neverExpected({ organizationId: "org-2" }), false);
  assert.equal(
    neverExpected({
      consentRecord: record({ bound: false }),
      organizationId: "org-2",
    }),
    true
  );
});

test("ISS-7516: withholds the claim on a machine whose level does carry transcripts", () => {
  assert.equal(
    neverExpected({ consentRecord: record({ tier: "full" }) }),
    false
  );
});
