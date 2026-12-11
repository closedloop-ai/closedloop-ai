import assert from "node:assert/strict";
import {
  DATA_SYNC_LEVELS,
  dataSyncLevelAllowsTranscripts,
} from "@repo/api/src/types/data-sync-level";
import { test } from "vitest";
import { syncTierAllowsTranscripts } from "../src/shared/contracts.js";
import {
  dataSyncLevelToBooleans,
  syncObservabilityTierToDataSyncLevel,
} from "../src/shared/data-sync-level.js";
import { SYNC_OBSERVABILITY_TIERS } from "../src/shared/sync-observability-tier.js";

test("every observability tier agrees with its data-sync level on transcripts", () => {
  for (const tier of SYNC_OBSERVABILITY_TIERS) {
    const level = syncObservabilityTierToDataSyncLevel(tier);

    assert.equal(
      dataSyncLevelAllowsTranscripts(level),
      syncTierAllowsTranscripts(tier),
      `tier "${tier}" maps to level "${level}", and the two predicates disagree about transcripts`
    );
  }
});

test("the agreement is a real constraint, not two constant falses", () => {
  const verdicts = SYNC_OBSERVABILITY_TIERS.map((tier) =>
    syncTierAllowsTranscripts(tier)
  );

  assert.ok(
    verdicts.includes(true),
    "no tier allows transcripts; the parity test above would be vacuous"
  );
  assert.ok(
    verdicts.includes(false),
    "every tier allows transcripts; the parity test above would be vacuous"
  );
});

test("every data-sync level agrees with the level-keyed transcript authority", () => {
  for (const level of DATA_SYNC_LEVELS) {
    assert.equal(
      dataSyncLevelAllowsTranscripts(level),
      dataSyncLevelToBooleans(level).transcriptSyncEnabled,
      `level "${level}" disagrees with dataSyncLevelToBooleans().transcriptSyncEnabled`
    );
  }
});

test("the level-keyed agreement is a real constraint, not two constant falses", () => {
  const verdicts = DATA_SYNC_LEVELS.map(
    (level) => dataSyncLevelToBooleans(level).transcriptSyncEnabled
  );

  assert.ok(verdicts.includes(true), "no level allows transcripts");
  assert.ok(verdicts.includes(false), "every level allows transcripts");
});
