import assert from "node:assert/strict";
import { AGENTS_CARD_ATTRIBUTE_LABELS_FLAG_KEY } from "@repo/api/src/types/agents-card-attribute-labels-flag";
import { AGENTS_DEFINITION_EMPTY_STATE_FLAG_KEY } from "@repo/api/src/types/agents-definition-empty-state-flag";
import { AGENTS_SOURCE_PROVENANCE_FLAG_KEY } from "@repo/api/src/types/agents-source-provenance-flag";
import { AGENTS_TYPE_TAB_OVERFLOW_FLAG_KEY } from "@repo/api/src/types/agents-type-tab-overflow-flag";
import { BRANCH_TIMELINE_COST_FALLBACK_MARKER_FLAG_KEY } from "@repo/api/src/types/branch-timeline-cost-fallback-marker-flag";
import { ELIGIBLE_BRANCH_NAVIGATION_FLAG_KEY } from "@repo/api/src/types/eligible-branch-navigation-flag";
import { RetiredFeatureFlag } from "@repo/api/src/types/retired-feature-flags";
import { SESSION_METRIC_POPULATION_DISCLOSURE_FLAG_KEY } from "@repo/api/src/types/session-metric-population-disclosure-flag";
import { afterEach, test } from "vitest";
import { RETIRED_LABS_SETTING_KEYS } from "../src/main/settings/labs-setting-key-ledger.js";
import { DEFAULT_DESKTOP_SETTINGS } from "../src/shared/contracts.js";
import {
  DESKTOP_AGENTS_CARD_ATTRIBUTE_LABELS_FEATURE_FLAG_KEY,
  DESKTOP_AGENTS_NAV_FEATURE_FLAG_KEY,
  DESKTOP_BRANCH_TIMELINE_COST_FALLBACK_MARKER_FEATURE_FLAG_KEY,
  DESKTOP_SESSION_METRIC_POPULATION_DISCLOSURE_FEATURE_FLAG_KEY,
  FEATURE_FLAGS,
  type FlagKey,
} from "../src/shared/feature-flags.js";
import {
  DESKTOP_ACTIVITY_COVERAGE_DIAGNOSTICS_FEATURE_FLAG_KEY,
  DESKTOP_AGENTS_DEFINITION_EMPTY_STATE_FEATURE_FLAG_KEY,
  DESKTOP_AGENTS_SOURCE_PROVENANCE_FEATURE_FLAG_KEY,
  DESKTOP_AGENTS_TYPE_TAB_OVERFLOW_FEATURE_FLAG_KEY,
  DESKTOP_LABS_NAV_FEATURE_FLAG_KEY,
} from "../src/shared/feature-flags-labs-detail.js";
import {
  cleanupFeatureFlagStores,
  makeFeatureFlagStore,
} from "./feature-flags-store-fixture.js";

afterEach(cleanupFeatureFlagStores);

test("ISS-14561: eligible Branch navigation has no Desktop registry entry or default", () => {
  assert.equal(
    FEATURE_FLAGS.find(
      (flag) => flag.key === ELIGIBLE_BRANCH_NAVIGATION_FLAG_KEY
    ),
    undefined
  );
  assert.equal(
    Object.hasOwn(
      DEFAULT_DESKTOP_SETTINGS,
      ELIGIBLE_BRANCH_NAVIGATION_FLAG_KEY
    ),
    false
  );
});

const RETIRED_GRID_TABLE_V2_LABS_KEY = "grid-table-v2";

test("ISS-9430/ISS-10301: the retired GridTable v2 Labs key is swept, not registered", () => {
  assert.equal(
    FEATURE_FLAGS.find((flag) => flag.key === RETIRED_GRID_TABLE_V2_LABS_KEY),
    undefined
  );
  assert.equal(
    Object.hasOwn(DEFAULT_DESKTOP_SETTINGS, RETIRED_GRID_TABLE_V2_LABS_KEY),
    false
  );
  assert.equal(
    RETIRED_LABS_SETTING_KEYS.includes(RETIRED_GRID_TABLE_V2_LABS_KEY),
    true
  );
});

test("retired shared flags are neither registered nor defaulted", () => {
  for (const key of Object.values(RetiredFeatureFlag)) {
    assert.equal(
      FEATURE_FLAGS.find((flag) => flag.key === key),
      undefined,
      key
    );
    assert.equal(Object.hasOwn(DEFAULT_DESKTOP_SETTINGS, key), false, key);
  }
});

for (const { issue, desktopKey, sharedKey } of [
  {
    issue: "ISS-5500",
    desktopKey: DESKTOP_AGENTS_DEFINITION_EMPTY_STATE_FEATURE_FLAG_KEY,
    sharedKey: AGENTS_DEFINITION_EMPTY_STATE_FLAG_KEY,
  },
  {
    issue: "ISS-4803",
    desktopKey: DESKTOP_AGENTS_TYPE_TAB_OVERFLOW_FEATURE_FLAG_KEY,
    sharedKey: AGENTS_TYPE_TAB_OVERFLOW_FLAG_KEY,
  },
  {
    issue: "ISS-5532",
    desktopKey: DESKTOP_AGENTS_CARD_ATTRIBUTE_LABELS_FEATURE_FLAG_KEY,
    sharedKey: AGENTS_CARD_ATTRIBUTE_LABELS_FLAG_KEY,
  },
  {
    issue: "ISS-5951",
    desktopKey: DESKTOP_BRANCH_TIMELINE_COST_FALLBACK_MARKER_FEATURE_FLAG_KEY,
    sharedKey: BRANCH_TIMELINE_COST_FALLBACK_MARKER_FLAG_KEY,
  },
  {
    issue: "ISS-7737",
    desktopKey: DESKTOP_SESSION_METRIC_POPULATION_DISCLOSURE_FEATURE_FLAG_KEY,
    sharedKey: SESSION_METRIC_POPULATION_DISCLOSURE_FLAG_KEY,
  },
]) {
  test(`${issue}: ${desktopKey} is a Labs flag, default OFF, and round-trips through getFlag/setFlag`, () => {
    assert.equal(desktopKey, sharedKey);

    const def = FEATURE_FLAGS.find((f) => f.key === desktopKey);
    assert.ok(def, "flag must be registered in FEATURE_FLAGS");
    assert.equal(def.default, false, "flag must default OFF");
    assert.equal(def.category, "Labs");
    assert.notEqual(
      def.hiddenFromLabs,
      true,
      "flag must remain an exposed Labs gate"
    );

    assert.equal(
      (DEFAULT_DESKTOP_SETTINGS as Record<string, unknown>)[desktopKey],
      false,
      "the shared key must have a DesktopSettings field defaulting to false"
    );

    const store = makeFeatureFlagStore();
    assert.equal(store.getFlag(desktopKey as FlagKey), false);
    store.setFlag(desktopKey as FlagKey, true);
    assert.equal(store.getFlag(desktopKey as FlagKey), true);
  });
}

test("ISS-4803: the type-tab overflow toggle declares its agentsNav dependency", () => {
  const def = FEATURE_FLAGS.find(
    (f) => f.key === DESKTOP_AGENTS_TYPE_TAB_OVERFLOW_FEATURE_FLAG_KEY
  );
  assert.ok(def, "flag must be registered in FEATURE_FLAGS");
  assert.equal(def.dependsOn, DESKTOP_AGENTS_NAV_FEATURE_FLAG_KEY);
});

test("ISS-5532: the card attribute-labels toggle declares its agentsNav dependency", () => {
  const def = FEATURE_FLAGS.find(
    (f) => f.key === DESKTOP_AGENTS_CARD_ATTRIBUTE_LABELS_FEATURE_FLAG_KEY
  );
  assert.ok(def, "flag must be registered in FEATURE_FLAGS");
  assert.equal(def.dependsOn, DESKTOP_AGENTS_NAV_FEATURE_FLAG_KEY);
});

for (const { desktopKey, e2eLiteral, spec } of [
  {
    desktopKey: DESKTOP_ACTIVITY_COVERAGE_DIAGNOSTICS_FEATURE_FLAG_KEY,
    e2eLiteral: "activity-coverage-diagnostics",
    spec: "diagnostics-coverage-tab.spec.ts",
  },
]) {
  test(`${desktopKey} matches the literal ${spec} seeds`, () => {
    assert.equal(desktopKey, e2eLiteral);
  });
}

test("ISS-5037: labsNav is an off-by-default, Labs-panel-HIDDEN container gate that round-trips", () => {
  const def = FEATURE_FLAGS.find(
    (f) => f.key === DESKTOP_LABS_NAV_FEATURE_FLAG_KEY
  );
  assert.ok(def, "labsNav must be registered in FEATURE_FLAGS");
  assert.equal(def.default, false, "the Labs section must default OFF");
  assert.equal(def.category, "Labs");
  assert.equal(
    def.hiddenFromLabs,
    true,
    "labsNav must NOT render as a generic Labs-panel toggle"
  );
  assert.equal(
    DEFAULT_DESKTOP_SETTINGS.labsNav,
    false,
    "the persisted DesktopSettings default must also be OFF"
  );

  const store = makeFeatureFlagStore();
  assert.equal(
    store.getFlag(DESKTOP_LABS_NAV_FEATURE_FLAG_KEY as FlagKey),
    false
  );
  store.setFlag(DESKTOP_LABS_NAV_FEATURE_FLAG_KEY as FlagKey, true);
  assert.equal(
    store.getFlag(DESKTOP_LABS_NAV_FEATURE_FLAG_KEY as FlagKey),
    true
  );
});

test("ISS-5037: toggling the Labs container leaves the per-item Labs flags untouched", () => {
  const store = makeFeatureFlagStore();
  store.setFlag("docsHelp" as FlagKey, true);
  store.setFlag("agentsNav" as FlagKey, true);

  store.setFlag(DESKTOP_LABS_NAV_FEATURE_FLAG_KEY as FlagKey, true);
  store.setFlag(DESKTOP_LABS_NAV_FEATURE_FLAG_KEY as FlagKey, false);

  assert.equal(store.getFlag("docsHelp" as FlagKey), true);
  assert.equal(store.getFlag("agentsNav" as FlagKey), true);
});

test("ISS-5009: agents-source-provenance-honesty is a Labs flag, default OFF, and round-trips through getFlag/setFlag", () => {
  assert.equal(
    DESKTOP_AGENTS_SOURCE_PROVENANCE_FEATURE_FLAG_KEY,
    AGENTS_SOURCE_PROVENANCE_FLAG_KEY
  );

  assert.equal(
    AGENTS_SOURCE_PROVENANCE_FLAG_KEY,
    "agents-source-provenance-honesty"
  );

  const def = FEATURE_FLAGS.find(
    (f) => f.key === DESKTOP_AGENTS_SOURCE_PROVENANCE_FEATURE_FLAG_KEY
  );
  assert.ok(def, "flag must be registered in FEATURE_FLAGS");
  assert.equal(def.default, false, "flag must default OFF");
  assert.equal(def.category, "Labs");
  assert.notEqual(
    def.hiddenFromLabs,
    true,
    "flag must remain an exposed Labs gate"
  );
  assert.equal(
    DEFAULT_DESKTOP_SETTINGS[
      DESKTOP_AGENTS_SOURCE_PROVENANCE_FEATURE_FLAG_KEY as FlagKey
    ],
    false,
    "the shipped default settings must carry the flag OFF"
  );

  const store = makeFeatureFlagStore();
  assert.equal(
    store.getFlag(DESKTOP_AGENTS_SOURCE_PROVENANCE_FEATURE_FLAG_KEY),
    false
  );
  store.setFlag(DESKTOP_AGENTS_SOURCE_PROVENANCE_FEATURE_FLAG_KEY, true);
  assert.equal(
    store.getFlag(DESKTOP_AGENTS_SOURCE_PROVENANCE_FEATURE_FLAG_KEY),
    true
  );
});
