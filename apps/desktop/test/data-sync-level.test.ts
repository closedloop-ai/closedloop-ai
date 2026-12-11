import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  DATA_SYNC_LEVELS,
  DataSyncLevel,
  RECOMMENDED_DATA_SYNC_LEVEL,
} from "@repo/api/src/types/data-sync-level";
import { afterEach, test } from "vitest";
import { SettingsStore } from "../src/main/settings/settings-store.js";
import type { SyncObservabilityTier } from "../src/shared/contracts.js";
import {
  coercePersistedDataSyncLevel,
  dataSyncLevelToBooleans,
  legacyFlagsToDataSyncLevel,
  normalizeDataSyncLevel,
  syncObservabilityTierToDataSyncLevel,
} from "../src/shared/data-sync-level.js";
import { SYNC_OBSERVABILITY_TIERS } from "../src/shared/sync-observability-tier.js";

const tempDirs: string[] = [];
const INVALID_LEVEL_RE = /Invalid data sync level/;
const UNHANDLED_LEVEL_RE = /Unhandled data sync level/;
const UNHANDLED_TIER_RE = /Unhandled sync observability tier/;
const UNMAPPED_PERSISTED_LEVEL: string = "quantum";
const UNMAPPED_LEGACY_TIER: string = "verbose";

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function makeStore(seed: Record<string, unknown> = {}): SettingsStore {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "data-sync-level-"));
  tempDirs.push(tmpDir);
  const storeName = "data-sync-level-test-settings";
  if (Object.keys(seed).length > 0) {
    fs.writeFileSync(
      path.join(tmpDir, `${storeName}.json`),
      JSON.stringify(seed)
    );
  }
  return new SettingsStore({ cwd: tmpDir, name: storeName });
}

test("dataSyncLevelToBooleans is exhaustive and correct per level", () => {
  assert.deepEqual(dataSyncLevelToBooleans(DataSyncLevel.Off), {
    cloudConnectionEnabled: false,
    transcriptSyncEnabled: false,
    syncObservabilityTier: "local",
  });
  assert.deepEqual(dataSyncLevelToBooleans(DataSyncLevel.Metadata), {
    cloudConnectionEnabled: true,
    transcriptSyncEnabled: false,
    syncObservabilityTier: "metadata",
  });
  assert.deepEqual(dataSyncLevelToBooleans(DataSyncLevel.Redacted), {
    cloudConnectionEnabled: true,
    transcriptSyncEnabled: false,
    syncObservabilityTier: "metadata",
  });
  assert.deepEqual(dataSyncLevelToBooleans(DataSyncLevel.Full), {
    cloudConnectionEnabled: true,
    transcriptSyncEnabled: true,
    syncObservabilityTier: "full",
  });
});

test("every level maps to a defined boolean set (no unmapped level)", () => {
  for (const level of DATA_SYNC_LEVELS) {
    const booleans = dataSyncLevelToBooleans(level);
    assert.equal(typeof booleans.cloudConnectionEnabled, "boolean");
    assert.equal(typeof booleans.transcriptSyncEnabled, "boolean");
    assert.ok(
      ["full", "metadata", "local"].includes(booleans.syncObservabilityTier)
    );
  }
});

test("only Full transcripts turns the transcript archive lane on", () => {
  const transcriptOnLevels = DATA_SYNC_LEVELS.filter(
    (level) => dataSyncLevelToBooleans(level).transcriptSyncEnabled
  );
  assert.deepEqual(transcriptOnLevels, [DataSyncLevel.Full]);
});

test("only Off disables the cloud connection", () => {
  const connectionOffLevels = DATA_SYNC_LEVELS.filter(
    (level) => !dataSyncLevelToBooleans(level).cloudConnectionEnabled
  );
  assert.deepEqual(connectionOffLevels, [DataSyncLevel.Off]);
});

test("migration: all-off legacy flags map to Off", () => {
  assert.equal(
    legacyFlagsToDataSyncLevel({
      cloudConnectionEnabled: false,
      transcriptSyncEnabled: false,
      syncObservabilityTier: null,
    }),
    DataSyncLevel.Off
  );
});

test("migration: connection off wins even if transcript sync was on", () => {
  assert.equal(
    legacyFlagsToDataSyncLevel({
      cloudConnectionEnabled: false,
      transcriptSyncEnabled: true,
      syncObservabilityTier: "full",
    }),
    DataSyncLevel.Off
  );
});

test("migration: transcript sync on (with connection) maps to Full", () => {
  assert.equal(
    legacyFlagsToDataSyncLevel({
      cloudConnectionEnabled: true,
      transcriptSyncEnabled: true,
      syncObservabilityTier: "full",
    }),
    DataSyncLevel.Full
  );
});

test("migration: connection on, transcript off, no tier maps to the metadata floor (ambiguous → less permissive)", () => {
  assert.equal(
    legacyFlagsToDataSyncLevel({
      cloudConnectionEnabled: true,
      transcriptSyncEnabled: false,
      syncObservabilityTier: null,
    }),
    DataSyncLevel.Metadata
  );
});

test("migration: connection on but tier pinned to local reconciles to Off (nothing was syncing)", () => {
  assert.equal(
    legacyFlagsToDataSyncLevel({
      cloudConnectionEnabled: true,
      transcriptSyncEnabled: false,
      syncObservabilityTier: "local",
    }),
    DataSyncLevel.Off
  );
});

test("migration: tier local wins over a stale transcriptSyncEnabled (never escalates to Full)", () => {
  assert.equal(
    legacyFlagsToDataSyncLevel({
      cloudConnectionEnabled: true,
      transcriptSyncEnabled: true,
      syncObservabilityTier: "local",
    }),
    DataSyncLevel.Off
  );
});

test("migration: full tier without transcript archiving maps to Redacted, not Full (no elevation of the transcript lane)", () => {
  const level = legacyFlagsToDataSyncLevel({
    cloudConnectionEnabled: true,
    transcriptSyncEnabled: false,
    syncObservabilityTier: "full",
  });
  assert.equal(level, DataSyncLevel.Redacted);
  assert.equal(dataSyncLevelToBooleans(level).transcriptSyncEnabled, false);
});

test("migration never escalates: derived transcript lane is never on unless it was on before", () => {
  const combos = [
    { cloudConnectionEnabled: true, transcriptSyncEnabled: false },
    { cloudConnectionEnabled: false, transcriptSyncEnabled: false },
  ] as const;
  const tiers = ["full", "metadata", "local", null] as const;
  for (const combo of combos) {
    for (const tier of tiers) {
      const level = legacyFlagsToDataSyncLevel({
        ...combo,
        syncObservabilityTier: tier,
      });
      assert.equal(
        dataSyncLevelToBooleans(level).transcriptSyncEnabled,
        false,
        `combo ${JSON.stringify({ ...combo, tier })} must not enable transcript sync`
      );
    }
  }
});

test("syncObservabilityTierToDataSyncLevel maps each tier to its canonical level", () => {
  assert.equal(
    syncObservabilityTierToDataSyncLevel("local"),
    DataSyncLevel.Off
  );
  assert.equal(
    syncObservabilityTierToDataSyncLevel("metadata"),
    DataSyncLevel.Metadata
  );
  assert.equal(
    syncObservabilityTierToDataSyncLevel("full"),
    DataSyncLevel.Full
  );
});

test("syncObservabilityTierToDataSyncLevel is the exact inverse of the tier column of dataSyncLevelToBooleans", () => {
  for (const tier of ["local", "metadata", "full"] as const) {
    const level = syncObservabilityTierToDataSyncLevel(tier);
    assert.equal(
      dataSyncLevelToBooleans(level).syncObservabilityTier,
      tier,
      `${tier} must round-trip through its canonical level`
    );
  }
});

test("syncObservabilityTierToDataSyncLevel never widens: metadata maps to Metadata, not Redacted/Full", () => {
  const level = syncObservabilityTierToDataSyncLevel("metadata");
  assert.notEqual(level, DataSyncLevel.Redacted);
  assert.notEqual(level, DataSyncLevel.Full);
  assert.equal(
    dataSyncLevelToBooleans(level).transcriptSyncEnabled,
    false,
    "a metadata-tier consent must never turn the transcript lane on"
  );
});

test("normalizeDataSyncLevel accepts each of the four literals", () => {
  for (const level of DATA_SYNC_LEVELS) {
    assert.equal(normalizeDataSyncLevel(level), level);
  }
});

test("normalizeDataSyncLevel rejects an out-of-contract string", () => {
  assert.throws(() => normalizeDataSyncLevel("everything"), {
    message: INVALID_LEVEL_RE,
  });
});

test("normalizeDataSyncLevel rejects a non-string payload", () => {
  assert.throws(() => normalizeDataSyncLevel(3), { message: INVALID_LEVEL_RE });
  assert.throws(() => normalizeDataSyncLevel(null), {
    message: INVALID_LEVEL_RE,
  });
});

test("setDataSyncLevel persists the level AND derives the connectivity/sync flags", () => {
  const store = makeStore();
  store.setDataSyncLevel(DataSyncLevel.Full);
  assert.equal(store.getDataSyncLevel(), DataSyncLevel.Full);
  assert.equal(store.getCloudConnectionEnabled(), true);
  assert.equal(store.getTranscriptSyncEnabled(), true);
  assert.equal(store.getSyncObservabilityTier(), "full");

  store.setDataSyncLevel(DataSyncLevel.Off);
  assert.equal(store.getDataSyncLevel(), DataSyncLevel.Off);
  assert.equal(store.getCloudConnectionEnabled(), false);
  assert.equal(store.getTranscriptSyncEnabled(), false);
  assert.equal(store.getSyncObservabilityTier(), "local");
});

test("a fresh install lands on the recommended level WITHOUT manufacturing sync consent", () => {
  const store = makeStore();
  assert.equal(RECOMMENDED_DATA_SYNC_LEVEL, DataSyncLevel.Full);
  assert.equal(store.getDataSyncLevel(), RECOMMENDED_DATA_SYNC_LEVEL);
  assert.equal(store.getSyncObservabilityTier(), null);
});

test("upgrade migration: an install with transcript sync + connection on lands on Full", () => {
  const store = makeStore({
    cloudConnectionEnabled: true,
    transcriptSyncEnabled: true,
  });
  assert.equal(store.getDataSyncLevel(), DataSyncLevel.Full);
});

test("upgrade migration: an all-off install lands on Off without escalation", () => {
  const store = makeStore({ cloudConnectionEnabled: false });
  assert.equal(store.getDataSyncLevel(), DataSyncLevel.Off);
  assert.equal(store.getCloudConnectionEnabled(), false);
  assert.equal(store.getTranscriptSyncEnabled(), false);
});

test("upgrade migration is a one-time backfill: an explicit persisted level is not overwritten", () => {
  const store = makeStore({
    dataSyncLevel: DataSyncLevel.Off,
    cloudConnectionEnabled: false,
    transcriptSyncEnabled: false,
  });
  assert.equal(store.getDataSyncLevel(), DataSyncLevel.Off);
});

test("upgrade migration preserves an existing full sync-consent tier (never downgrades it)", () => {
  const store = makeStore({
    cloudConnectionEnabled: true,
    transcriptSyncEnabled: false,
    syncObservabilityTier: "full",
  });
  assert.equal(store.getDataSyncLevel(), DataSyncLevel.Redacted);
  assert.equal(
    store.getSyncObservabilityTier(),
    "full",
    "the separately-consented full tier must survive the migration"
  );
});

test("getDataSyncLevel reconciles a stale persisted level against live flags (Relay/Gateway toggle drift)", () => {
  const store = makeStore();
  store.setDataSyncLevel(DataSyncLevel.Full);
  assert.equal(store.getDataSyncLevel(), DataSyncLevel.Full);
  store.setCloudConnectionEnabled(false);
  assert.equal(
    store.getDataSyncLevel(),
    DataSyncLevel.Off,
    "a live disconnect must reconcile the displayed level to Off"
  );
});

test("getDataSyncLevel returns the persisted level when live flags still agree", () => {
  const store = makeStore();
  store.setDataSyncLevel(DataSyncLevel.Metadata);
  assert.equal(store.getDataSyncLevel(), DataSyncLevel.Metadata);
});

test("coercePersistedDataSyncLevel returns a known level unchanged", () => {
  for (const level of DATA_SYNC_LEVELS) {
    assert.equal(
      coercePersistedDataSyncLevel(level, {
        cloudConnectionEnabled: true,
        transcriptSyncEnabled: false,
        syncObservabilityTier: "metadata",
      }),
      level
    );
  }
});

test("coercePersistedDataSyncLevel falls back to the non-escalating legacy derivation for an unknown value", () => {
  const offFlags = {
    cloudConnectionEnabled: false,
    transcriptSyncEnabled: false,
    syncObservabilityTier: null,
  };
  assert.equal(
    coercePersistedDataSyncLevel("ultra", offFlags),
    DataSyncLevel.Off
  );
  assert.equal(coercePersistedDataSyncLevel(42, offFlags), DataSyncLevel.Off);
  assert.equal(
    coercePersistedDataSyncLevel(
      { some: "object" },
      {
        cloudConnectionEnabled: true,
        transcriptSyncEnabled: false,
        syncObservabilityTier: "metadata",
      }
    ),
    DataSyncLevel.Metadata
  );
});

test("getDataSyncLevel does not throw on an out-of-contract persisted level from a downgrade", () => {
  const store = makeStore({
    dataSyncLevel: "ultra",
    cloudConnectionEnabled: true,
    transcriptSyncEnabled: false,
    syncObservabilityTier: "metadata",
  });
  assert.doesNotThrow(() => store.getDataSyncLevel());
  assert.equal(store.getDataSyncLevel(), DataSyncLevel.Metadata);
});

test("setDataSyncLevel persists level + flags as one atomic write (survives a fresh reload)", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "data-sync-atomic-"));
  tempDirs.push(tmpDir);
  const storeName = "data-sync-atomic-test-settings";
  const store = new SettingsStore({ cwd: tmpDir, name: storeName });
  store.setDataSyncLevel(DataSyncLevel.Full);
  store.setDataSyncLevel(DataSyncLevel.Off);

  const persisted = JSON.parse(
    fs.readFileSync(path.join(tmpDir, `${storeName}.json`), "utf8")
  ) as Record<string, unknown>;
  assert.equal(persisted.dataSyncLevel, DataSyncLevel.Off);
  assert.equal(persisted.cloudConnectionEnabled, false);
  assert.equal(persisted.transcriptSyncEnabled, false);
  assert.equal(persisted.syncObservabilityTier, "local");

  const reloaded = new SettingsStore({ cwd: tmpDir, name: storeName });
  assert.equal(reloaded.getDataSyncLevel(), DataSyncLevel.Off);
  assert.equal(reloaded.getCloudConnectionEnabled(), false);
  assert.equal(reloaded.getTranscriptSyncEnabled(), false);
});

test("dataSyncLevelToBooleans refuses an unmapped level instead of deriving some other level's egress", () => {
  assert.throws(
    () => dataSyncLevelToBooleans(UNMAPPED_PERSISTED_LEVEL as DataSyncLevel),
    { message: UNHANDLED_LEVEL_RE }
  );

  const coerced = coercePersistedDataSyncLevel(UNMAPPED_PERSISTED_LEVEL, {
    cloudConnectionEnabled: false,
    transcriptSyncEnabled: false,
    syncObservabilityTier: null,
  });
  assert.equal(coerced, DataSyncLevel.Off);
  assert.doesNotThrow(() => dataSyncLevelToBooleans(coerced));
});

test("syncObservabilityTierToDataSyncLevel refuses an unknown legacy tier instead of guessing a level", () => {
  assert.throws(
    () =>
      syncObservabilityTierToDataSyncLevel(
        UNMAPPED_LEGACY_TIER as SyncObservabilityTier
      ),
    { message: UNHANDLED_TIER_RE }
  );

  for (const tier of SYNC_OBSERVABILITY_TIERS) {
    assert.doesNotThrow(() => syncObservabilityTierToDataSyncLevel(tier));
  }
});
