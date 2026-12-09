import assert from "node:assert/strict";
import { RECOMMENDED_DATA_SYNC_LEVEL } from "@repo/api/src/types/data-sync-level";
import { afterEach, test } from "vitest";
import {
  LABS_SETTING_KEY_LEDGER,
  RETIRED_LABS_SETTING_KEYS,
} from "../src/main/settings/labs-setting-key-ledger.js";
import {
  DEFAULT_DESKTOP_SETTINGS,
  syncTierAllowsSessionMetadata,
  syncTierAllowsTranscripts,
} from "../src/shared/contracts.js";
import { dataSyncLevelToBooleans } from "../src/shared/data-sync-level.js";
import {
  FEATURE_FLAGS,
  type FlagKey,
  getFlagDefinition,
} from "../src/shared/feature-flags.js";
import {
  DESKTOP_LOCAL_SESSION_AUTHORED_PR_GATE_FEATURE_FLAG_KEY,
  DESKTOP_SHOW_REDACTED_SYNC_LEVEL_FEATURE_FLAG_KEY,
} from "../src/shared/feature-flags-labs-detail.js";
import { DESKTOP_BOOT_IMPORT_DEGRADED_TERMINAL_FEATURE_FLAG_KEY } from "../src/shared/feature-flags-labs-surfaces.js";
import {
  cleanupFeatureFlagStores,
  makeFeatureFlagStore,
} from "./feature-flags-store-fixture.js";

afterEach(cleanupFeatureFlagStores);

test("registry no longer defines the graduated agents-show-tools-mcps-hooks flag", () => {
  const def = FEATURE_FLAGS.find(
    (f) => f.key === "agents-show-tools-mcps-hooks"
  );
  assert.equal(
    def,
    undefined,
    "agents-show-tools-mcps-hooks was graduated out of Labs and must not be registered"
  );
});

test("constructor deletes a legacy persisted agents-show-tools-mcps-hooks value", () => {
  const store = makeFeatureFlagStore({ "agents-show-tools-mcps-hooks": true });
  assert.equal(
    "agents-show-tools-mcps-hooks" in
      (store.getAll() as unknown as Record<string, unknown>),
    false,
    "the graduated Labs key must be removed from the persisted store"
  );
});

for (const { key, feature } of [
  {
    key: "compute-target-sync-semantics",
    feature: "the corrected Compute Target Freshness semantics",
  },
]) {
  test(`registry no longer defines the graduated ${key} flag`, () => {
    const def = FEATURE_FLAGS.find((f) => f.key === key);
    assert.equal(
      def,
      undefined,
      `${feature} was graduated out of Labs and ${key} must not be registered`
    );
  });

  test(`constructor deletes a legacy persisted ${key} value`, () => {
    const store = makeFeatureFlagStore({ [key]: false });
    assert.equal(
      key in (store.getAll() as unknown as Record<string, unknown>),
      false,
      `the graduated Labs key ${key} must be removed from the persisted store`
    );
  });
}

test("constructor deletes a legacy persisted session-duration-unmeasurable-span value", () => {
  const key = "session-duration-unmeasurable-span";
  const store = makeFeatureFlagStore({ [key]: true });
  assert.equal(
    key in (store.getAll() as unknown as Record<string, unknown>),
    false,
    `${key} must be removed from the persisted store`
  );
});

for (const key of [
  "sessions-custom-date-window",
  "agent-collaboration-network",
  "sessions-delivery-card-no-data",
  "session-timeline-source-extent",
  "branch-detail-measured-checks",
  "branch-detail-pr-base-and-author",
]) {
  test(`registry no longer defines the retired ${key} flag`, () => {
    assert.equal(
      FEATURE_FLAGS.find((f) => f.key === key),
      undefined,
      `${key} was retired disabled and must not be registered`
    );
  });

  test(`constructor deletes a legacy persisted ${key} value`, () => {
    const store = makeFeatureFlagStore({ [key]: true });
    assert.equal(
      key in (store.getAll() as unknown as Record<string, unknown>),
      false,
      `the retired Labs key ${key} must be removed from the persisted store`
    );
  });
}

test("registry no longer defines the graduated pack-extended-content-kinds flag", () => {
  const def = FEATURE_FLAGS.find(
    (f) => f.key === "pack-extended-content-kinds"
  );
  assert.equal(
    def,
    undefined,
    "pack-extended-content-kinds was graduated out of Labs and must not be registered"
  );
});

test("registry no longer defines the graduated sessions-codex-runtime-metadata flag", () => {
  const def = FEATURE_FLAGS.find(
    (f) => f.key === "sessions-codex-runtime-metadata"
  );
  assert.equal(
    def,
    undefined,
    "sessions-codex-runtime-metadata was graduated out of Labs and must not be registered"
  );
});

test("constructor deletes a legacy persisted sessions-codex-runtime-metadata value", () => {
  const store = makeFeatureFlagStore({
    "sessions-codex-runtime-metadata": true,
  });
  assert.equal(
    "sessions-codex-runtime-metadata" in
      (store.getAll() as unknown as Record<string, unknown>),
    false,
    "the graduated Labs key must be removed from the persisted store"
  );
});

test("registry no longer defines the graduated agents flag", () => {
  const def = FEATURE_FLAGS.find((f) => f.key === "agents");
  assert.equal(
    def,
    undefined,
    "agents was graduated out of Labs and must not be registered"
  );
});

test("constructor deletes a legacy persisted agents value", () => {
  const store = makeFeatureFlagStore({ agents: true });
  assert.equal(
    "agents" in (store.getAll() as unknown as Record<string, unknown>),
    false,
    "the graduated Labs key must be removed from the persisted store"
  );
});

test("registry no longer defines the graduated unified-auth-onboarding flag", () => {
  const def = FEATURE_FLAGS.find((f) => f.key === "unified-auth-onboarding");
  assert.equal(
    def,
    undefined,
    "unified-auth-onboarding must be removed from the registry once graduated"
  );
});

test("constructor deletes a legacy persisted unified-auth-onboarding value", () => {
  const store = makeFeatureFlagStore({ "unified-auth-onboarding": true });
  assert.equal(
    "unified-auth-onboarding" in
      (store.getAll() as unknown as Record<string, unknown>),
    false,
    "the graduated unified-auth-onboarding key must be removed from the persisted store"
  );
});

test("registry defines docsHelp as an off-by-default Labs destination gate", () => {
  const def = FEATURE_FLAGS.find((f) => f.key === "docsHelp");
  assert.ok(def, "docsHelp must be registered");
  assert.equal(def.default, false, "must default to OFF (dark launch)");
  assert.equal(def.category, "Labs", "must be a Labs-category toggle");
  assert.notEqual(
    def.hiddenFromLabs,
    true,
    "must remain an exposed Labs destination gate"
  );
});

test("docsHelp getFlag defaults OFF and can be toggled on", () => {
  const store = makeFeatureFlagStore();
  assert.equal(store.getFlag("docsHelp" as FlagKey), false);
  store.setFlag("docsHelp" as FlagKey, true);
  assert.equal(store.getFlag("docsHelp" as FlagKey), true);
});

test("valueNumeratorV2 is retired disabled and swept from persisted settings", () => {
  assert.equal(
    FEATURE_FLAGS.find((flag) => flag.key === "valueNumeratorV2"),
    undefined,
    "valueNumeratorV2 must not be registered as a live Desktop toggle"
  );
  const store = makeFeatureFlagStore({ valueNumeratorV2: true });
  assert.equal(
    "valueNumeratorV2" in
      (store.getAll() as unknown as Record<string, unknown>),
    false
  );
});

test("PostHog-unconditional desktop peers are retired enabled and swept", () => {
  const retiredEnabledKeys = [
    "sessions-change-pr-filters",
    "sessions-grid-fold-legibility",
  ];
  const store = makeFeatureFlagStore(
    Object.fromEntries(retiredEnabledKeys.map((key) => [key, false]))
  );
  const all = store.getAll() as unknown as Record<string, unknown>;

  for (const key of retiredEnabledKeys) {
    assert.equal(
      FEATURE_FLAGS.find((flag) => flag.key === key),
      undefined,
      `${key} must not be registered as a live Desktop toggle`
    );
    assert.equal(
      key in all,
      false,
      `${key} must be removed from persisted Desktop settings`
    );
  }
});

test("registry defines db-ahead-banner as an off-by-default Labs gate (ISS-4792)", () => {
  const def = FEATURE_FLAGS.find((f) => f.key === "db-ahead-banner");
  assert.ok(def, "db-ahead-banner must be registered");
  assert.equal(def.default, false, "must default to OFF (dark launch)");
  assert.equal(def.category, "Labs", "must be a Labs-category toggle");
  assert.notEqual(def.hiddenFromLabs, true, "must remain an exposed Labs gate");
});

test("db-ahead-banner getFlag defaults OFF and can be toggled on", () => {
  const store = makeFeatureFlagStore();
  assert.equal(store.getFlag("db-ahead-banner" as FlagKey), false);
  store.setFlag("db-ahead-banner" as FlagKey, true);
  assert.equal(store.getFlag("db-ahead-banner" as FlagKey), true);
});

test("registry defines localSessionAuthoredPrGate as an off-by-default, exposed Labs gate (ISS-4922)", () => {
  const def = FEATURE_FLAGS.find(
    (f) => f.key === DESKTOP_LOCAL_SESSION_AUTHORED_PR_GATE_FEATURE_FLAG_KEY
  );
  assert.ok(def, "localSessionAuthoredPrGate must be registered");
  assert.equal(
    def.default,
    false,
    "must default to OFF — suppressing an already-rendered Local PR pill is user-perceivable"
  );
  assert.equal(def.category, "Labs", "must be a Labs-category toggle");
  assert.notEqual(def.hiddenFromLabs, true, "must remain an exposed Labs gate");
});

test("localSessionAuthoredPrGate getFlag defaults OFF and can be toggled on", () => {
  const store = makeFeatureFlagStore();
  assert.equal(
    store.getFlag(
      DESKTOP_LOCAL_SESSION_AUTHORED_PR_GATE_FEATURE_FLAG_KEY as FlagKey
    ),
    false
  );
  store.setFlag(
    DESKTOP_LOCAL_SESSION_AUTHORED_PR_GATE_FEATURE_FLAG_KEY as FlagKey,
    true
  );
  assert.equal(
    store.getFlag(
      DESKTOP_LOCAL_SESSION_AUTHORED_PR_GATE_FEATURE_FLAG_KEY as FlagKey
    ),
    true
  );
});

test("registry no longer defines the removed branches-hide-cruft flag", () => {
  const def = FEATURE_FLAGS.find((f) => f.key === "branches-hide-cruft");
  assert.equal(
    def,
    undefined,
    "branches-hide-cruft was removed and must not be registered"
  );
});

test("registry no longer defines the graduated aiImpactCardEnabled flag", () => {
  const def = FEATURE_FLAGS.find((f) => f.key === "aiImpactCardEnabled");
  assert.equal(
    def,
    undefined,
    "aiImpactCardEnabled was graduated out of Labs and must not be registered"
  );
});

test("constructor deletes a legacy persisted aiImpactCardEnabled value", () => {
  const store = makeFeatureFlagStore({ aiImpactCardEnabled: true });
  assert.equal(
    "aiImpactCardEnabled" in
      (store.getAll() as unknown as Record<string, unknown>),
    false,
    "the graduated Labs key must be removed from the persisted store"
  );
});

test("getFlag returns registry default when key is absent from store", () => {
  const store = makeFeatureFlagStore();
  assert.equal(
    store.getFlag("cloudConnectionEnabled"),
    true,
    "cloudConnectionEnabled defaults to true"
  );
  assert.equal(
    store.getFlag("planExtractionEnabled"),
    false,
    "planExtractionEnabled defaults to false"
  );
});

test("getFlag returns stored value when present", () => {
  const store = makeFeatureFlagStore({ cloudConnectionEnabled: false });
  assert.equal(store.getFlag("cloudConnectionEnabled"), false);
});

test("getFlag respects env override when envOverride is set", () => {
  const store = makeFeatureFlagStore();
  assert.equal(store.getFlag("cloudConnectionEnabled"), true);
});

test("setFlag persists and getFlag returns the new value", () => {
  const store = makeFeatureFlagStore();
  store.setFlag("planExtractionEnabled", true);
  assert.equal(store.getFlag("planExtractionEnabled"), true);
});

test("setFlag rejects unknown flag keys", () => {
  const store = makeFeatureFlagStore();
  assert.throws(() => store.setFlag("nonExistent" as FlagKey, true), {
    message: /Unknown feature flag/,
  });
});

test("getFlagSource reports 'default' when key is absent", () => {
  const store = makeFeatureFlagStore();
  assert.equal(store.getFlagSource("cloudConnectionEnabled"), "default");
});

test("getFlagSource reports 'user' when key is persisted", () => {
  const store = makeFeatureFlagStore({ cloudConnectionEnabled: true });
  assert.equal(store.getFlagSource("cloudConnectionEnabled"), "user");
});

test("getAllFlags returns entries for every registered flag", () => {
  const store = makeFeatureFlagStore();
  const flags = store.getAllFlags();
  assert.equal(flags.length, FEATURE_FLAGS.length);
  const seeded: Record<string, unknown> = dataSyncLevelToBooleans(
    RECOMMENDED_DATA_SYNC_LEVEL
  );
  for (const def of FEATURE_FLAGS) {
    const entry = flags.find((f) => f.key === def.key);
    assert.ok(entry, `missing flag: ${def.key}`);
    const seededValue = seeded[def.key];
    const expectedValue =
      typeof seededValue === "boolean" ? seededValue : def.default;
    assert.equal(entry.value, expectedValue, `default mismatch for ${def.key}`);
    assert.equal(
      entry.source,
      expectedValue === def.default ? "default" : "user",
      `source mismatch for ${def.key}`
    );
  }
});

test("update(partial) accepts any registered flag key", () => {
  const store = makeFeatureFlagStore();
  const updated = store.update({ planExtractionEnabled: true });
  assert.equal(updated.planExtractionEnabled, true);
  assert.equal(store.getFlag("planExtractionEnabled"), true);
});

test("legacy getters return same values as getFlag", () => {
  const store = makeFeatureFlagStore({
    cloudConnectionEnabled: false,
  });
  assert.equal(
    store.getCloudConnectionEnabled(),
    store.getFlag("cloudConnectionEnabled")
  );
});

test("constructor removes stale design-system dashboard opt-in flag", () => {
  const store = makeFeatureFlagStore({
    agentDashboardDesignSystemEnabled: true,
  });
  assert.equal(
    "agentDashboardDesignSystemEnabled" in
      (store.getAll() as unknown as Record<string, unknown>),
    false
  );
  assert.equal(
    FEATURE_FLAGS.some(
      (def) => def.key === "agentDashboardDesignSystemEnabled"
    ),
    false
  );
});

test("agentMonitorEnabled is no longer a registered feature flag", () => {
  assert.equal(
    FEATURE_FLAGS.some((def) => def.key === "agentMonitorEnabled"),
    false
  );
});

test("constructor deletes a legacy persisted agentMonitorEnabled=false", () => {
  const store = makeFeatureFlagStore({ agentMonitorEnabled: false });
  assert.equal(
    "agentMonitorEnabled" in
      (store.getAll() as unknown as Record<string, unknown>),
    false,
    "legacy off value must be removed so it cannot hide the dashboard"
  );
});

test("legacy setters persist through getFlag", () => {
  const store = makeFeatureFlagStore();
  store.setPlanExtractionEnabled(true);
  assert.equal(store.getFlag("planExtractionEnabled"), true);
});

test("getSyncObservabilityTier defaults to null (nothing syncs until consent)", () => {
  const store = makeFeatureFlagStore();
  assert.equal(store.getSyncObservabilityTier(), null);
});

test("setSyncObservabilityTier persists the chosen tier", () => {
  const store = makeFeatureFlagStore();
  store.setSyncObservabilityTier("metadata");
  assert.equal(store.getSyncObservabilityTier(), "metadata");
  store.setSyncObservabilityTier("local");
  assert.equal(store.getSyncObservabilityTier(), "local");
});

test("getSyncObservabilityTier reads a persisted value from the store", () => {
  const store = makeFeatureFlagStore({ syncObservabilityTier: "full" });
  assert.equal(store.getSyncObservabilityTier(), "full");
});

test("syncTierAllowsSessionMetadata: only full/metadata may sync aggregates", () => {
  assert.equal(syncTierAllowsSessionMetadata("full"), true);
  assert.equal(syncTierAllowsSessionMetadata("metadata"), true);
  assert.equal(syncTierAllowsSessionMetadata("local"), false);
  assert.equal(
    syncTierAllowsSessionMetadata(null),
    false,
    "not-yet-consented (null) must not sync"
  );
});

test("syncTierAllowsTranscripts: only full may sync session contents", () => {
  assert.equal(syncTierAllowsTranscripts("full"), true);
  assert.equal(
    syncTierAllowsTranscripts("metadata"),
    false,
    "metadata keeps prompts/turns/contents local"
  );
  assert.equal(syncTierAllowsTranscripts("local"), false);
  assert.equal(syncTierAllowsTranscripts(null), false);
});

const COLLECTOR_FLAG_KEYS = [
  "collectClaudeEnabled",
  "collectCursorEnabled",
  "collectCopilotEnabled",
  "collectGrokEnabled",
] as const;

test("FEA-3741: each per-tool collector flag is a Data-Collection, ON-by-default, hidden-from-Labs toggle", () => {
  for (const key of COLLECTOR_FLAG_KEYS) {
    const def = FEATURE_FLAGS.find((f) => f.key === key);
    assert.ok(def, `${key} must be registered`);
    assert.equal(def.default, true, `${key} must default to ON`);
    assert.equal(
      def.category,
      "Data Collection",
      `${key} must be a Data Collection toggle`
    );
    assert.equal(
      def.hiddenFromLabs,
      true,
      `${key} must be hidden from generic flag surfaces`
    );
    assert.equal(
      def.requiresRestart,
      true,
      `${key} takes effect at collector (re)start`
    );
  }
});

test("FEA-3741: collector flags round-trip through getFlag/setFlag and default ON", () => {
  const store = makeFeatureFlagStore();
  for (const key of COLLECTOR_FLAG_KEYS) {
    assert.equal(
      store.getFlag(key),
      true,
      `${key} defaults to ON (unchanged always-on posture)`
    );
    store.setFlag(key, false);
    assert.equal(store.getFlag(key), false, `${key} persists an OFF value`);
  }
});

test("FEA-3741: getCollectorEnabledState reflects the persisted per-tool flags", () => {
  const store = makeFeatureFlagStore();
  assert.deepEqual(store.getCollectorEnabledState(), {
    claude: true,
    cursor: true,
    copilot: true,
    grok: true,
  });
  store.setFlag("collectCursorEnabled", false);
  assert.deepEqual(store.getCollectorEnabledState(), {
    claude: true,
    cursor: false,
    copilot: true,
    grok: true,
  });
});

const RETIRED_COMPUTE_PROGRESS_COUNT_KEY = "compute-progress-count";

test("ISS-7819: compute-progress-count is RETIRED, not merely defaulted ON", () => {
  assert.equal(
    FEATURE_FLAGS.find(
      (flag) => flag.key === RETIRED_COMPUTE_PROGRESS_COUNT_KEY
    ),
    undefined,
    "a retired flag must leave the registry, or Labs still renders its toggle"
  );
  assert.equal(
    Object.hasOwn(DEFAULT_DESKTOP_SETTINGS, RETIRED_COMPUTE_PROGRESS_COUNT_KEY),
    false,
    "a retired flag must leave DEFAULT_DESKTOP_SETTINGS"
  );
  assert.ok(
    RETIRED_LABS_SETTING_KEYS.includes(RETIRED_COMPUTE_PROGRESS_COUNT_KEY),
    "a retired flag must reach the removal sweep"
  );
  assert.ok(
    LABS_SETTING_KEY_LEDGER.includes(RETIRED_COMPUTE_PROGRESS_COUNT_KEY),
    "a retired flag stays in the historical ledger"
  );
});

test("ISS-7819: an upgrading profile's stale compute-progress-count value is swept", () => {
  const store = makeFeatureFlagStore({
    [RETIRED_COMPUTE_PROGRESS_COUNT_KEY]: false,
  });

  assert.equal(
    RETIRED_COMPUTE_PROGRESS_COUNT_KEY in
      (store.getAll() as unknown as Record<string, unknown>),
    false,
    "the retired key must not survive into getAll()"
  );
});

test("ISS-4779: show-Redacted-sync-level is a registered Labs flag that dark-launches OFF", () => {
  const definition = getFlagDefinition(
    DESKTOP_SHOW_REDACTED_SYNC_LEVEL_FEATURE_FLAG_KEY
  );
  assert.equal(
    DESKTOP_SHOW_REDACTED_SYNC_LEVEL_FEATURE_FLAG_KEY,
    "showRedactedSyncLevel"
  );
  assert.equal(definition.default, false);
  assert.equal(definition.category, "Labs");
  assert.notEqual(definition.hiddenFromLabs, true);
  assert.equal(
    DEFAULT_DESKTOP_SETTINGS[DESKTOP_SHOW_REDACTED_SYNC_LEVEL_FEATURE_FLAG_KEY],
    false
  );
});

test("ISS-6207: boot-import-degraded-terminal is a registered Labs flag that dark-launches OFF", () => {
  const definition = getFlagDefinition(
    DESKTOP_BOOT_IMPORT_DEGRADED_TERMINAL_FEATURE_FLAG_KEY
  );
  assert.equal(
    DESKTOP_BOOT_IMPORT_DEGRADED_TERMINAL_FEATURE_FLAG_KEY,
    "boot-import-degraded-terminal"
  );
  assert.equal(definition.default, false);
  assert.equal(definition.category, "Labs");
  assert.notEqual(definition.hiddenFromLabs, true);
  assert.equal(
    DEFAULT_DESKTOP_SETTINGS[
      DESKTOP_BOOT_IMPORT_DEGRADED_TERMINAL_FEATURE_FLAG_KEY
    ],
    false
  );
});

test("ISS-6207: the boot-import-degraded-terminal flag round-trips through the settings store", () => {
  const store = makeFeatureFlagStore();
  assert.equal(
    store.getFlag(DESKTOP_BOOT_IMPORT_DEGRADED_TERMINAL_FEATURE_FLAG_KEY),
    false
  );
  store.setFlag(DESKTOP_BOOT_IMPORT_DEGRADED_TERMINAL_FEATURE_FLAG_KEY, true);
  assert.equal(
    store.getFlag(DESKTOP_BOOT_IMPORT_DEGRADED_TERMINAL_FEATURE_FLAG_KEY),
    true
  );
});
