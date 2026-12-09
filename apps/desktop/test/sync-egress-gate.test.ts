import assert from "node:assert/strict";
import { test } from "vitest";
import {
  sessionMetadataEgressAllowed,
  transcriptEgressAllowed,
  transcriptEgressGate,
} from "../src/main/agent-sync/sync-egress-gate.js";
import { TranscriptEgressGate } from "../src/shared/transcript-sync-status-contract.js";

test("sessionMetadataEgressAllowed: a metadata-or-fuller tier, and nothing less", () => {
  assert.equal(sessionMetadataEgressAllowed({ tier: "metadata" }), true);
  assert.equal(sessionMetadataEgressAllowed({ tier: "full" }), true);
  assert.equal(sessionMetadataEgressAllowed({ tier: "local" }), false);
  assert.equal(sessionMetadataEgressAllowed({ tier: null }), false);
});

test("transcriptEgressAllowed: the `full` tier, and nothing less", () => {
  assert.equal(transcriptEgressAllowed({ tier: "full" }), true);
  assert.equal(transcriptEgressAllowed({ tier: "metadata" }), false);
  assert.equal(transcriptEgressAllowed({ tier: "local" }), false);
  assert.equal(transcriptEgressAllowed({ tier: null }), false);
});

test("ISS-5348: transcriptEgressGate answers a settled verdict for every tier", () => {
  assert.equal(
    transcriptEgressGate({ tier: "full" }),
    TranscriptEgressGate.Allowed
  );
  for (const tier of ["metadata", "local"] as const) {
    assert.equal(
      transcriptEgressGate({ tier }),
      TranscriptEgressGate.Denied,
      `tier ${tier} is a settled no`
    );
  }
  assert.equal(
    transcriptEgressGate({ tier: null }),
    TranscriptEgressGate.Denied,
    "a not-yet-consented tier is settled too — the user has simply not opted in"
  );
});

test("ISS-5348: transcriptEgressAllowed is exactly `gate === Allowed`", () => {
  for (const tier of ["full", "metadata", "local", null] as const) {
    assert.equal(
      transcriptEgressAllowed({ tier }),
      transcriptEgressGate({ tier }) === TranscriptEgressGate.Allowed,
      `tier ${tier}`
    );
  }
});
