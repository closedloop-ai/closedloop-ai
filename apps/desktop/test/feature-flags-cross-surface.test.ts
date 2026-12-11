import assert from "node:assert/strict";
import { AGENTS_NAV_FLAG_KEY } from "@repo/api/src/types/agents-nav-flag";
import { BRANCH_DETAIL_METRIC_HONESTY_FLAG_KEY } from "@repo/api/src/types/branch-detail-metric-honesty-flag";
import { SESSIONS_BRANCHES_TAB_TITLES_FLAG_KEY } from "@repo/api/src/types/sessions-branches-tab-titles-flag";
import { TAG_CREATE_COLOR_FLAG_KEY } from "@repo/api/src/types/tag-create-color-flag";
import { afterEach, test } from "vitest";
import {
  DESKTOP_AGENTS_NAV_FEATURE_FLAG_KEY,
  DESKTOP_BRANCH_TIMELINE_COST_FALLBACK_MARKER_FEATURE_FLAG_KEY,
  DESKTOP_SESSION_METRIC_POPULATION_DISCLOSURE_FEATURE_FLAG_KEY,
  DESKTOP_SESSION_TRACE_EVIDENCE_DISCLOSURE_FEATURE_FLAG_KEY,
  FEATURE_FLAGS,
  type FlagKey,
} from "../src/shared/feature-flags.js";
import {
  DESKTOP_SESSIONS_BRANCHES_TAB_TITLES_FEATURE_FLAG_KEY,
  DESKTOP_TAG_CREATE_COLOR_FEATURE_FLAG_KEY,
} from "../src/shared/feature-flags-labs-surfaces.js";
import { DESKTOP_SESSION_TIMELINE_SYNTHESIZED_COST_FEATURE_FLAG_KEY } from "../src/shared/feature-flags-shared-ui.js";
import {
  cleanupFeatureFlagStores,
  makeFeatureFlagStore,
} from "./feature-flags-store-fixture.js";

afterEach(cleanupFeatureFlagStores);

for (const { issue, desktopKey, sharedKey } of [
  {
    issue: "ISS-6385",
    desktopKey: DESKTOP_TAG_CREATE_COLOR_FEATURE_FLAG_KEY,
    sharedKey: TAG_CREATE_COLOR_FLAG_KEY,
  },
  {
    issue: "ISS-5574",
    desktopKey: DESKTOP_SESSIONS_BRANCHES_TAB_TITLES_FEATURE_FLAG_KEY,
    sharedKey: SESSIONS_BRANCHES_TAB_TITLES_FLAG_KEY,
  },
  {
    issue: "ISS-5041/ISS-7835",
    desktopKey: DESKTOP_AGENTS_NAV_FEATURE_FLAG_KEY,
    sharedKey: AGENTS_NAV_FLAG_KEY,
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

    const store = makeFeatureFlagStore();
    assert.equal(store.getFlag(desktopKey as FlagKey), false);
    store.setFlag(desktopKey as FlagKey, true);
    assert.equal(store.getFlag(desktopKey as FlagKey), true);
  });
}

for (const { desktopKey, e2eLiteral, spec } of [
  {
    desktopKey: DESKTOP_AGENTS_NAV_FEATURE_FLAG_KEY,
    e2eLiteral: "agentsNav",
    spec: "labs-gating-withdrawal.spec.ts",
  },
]) {
  test(`${desktopKey} matches the literal ${spec} seeds`, () => {
    assert.equal(desktopKey, e2eLiteral);
  });
}

test("ISS-5131: the two retired session-Duration flags are gone from a future generic flag surface", () => {
  for (const retiredKey of [
    "session-duration-unmeasurable-span",
    "sessions-duration-calendar-qualifier",
  ]) {
    assert.equal(
      FEATURE_FLAGS.find((f) => f.key === retiredKey),
      undefined,
      `${retiredKey} must not be offered in a future generic flag surface: nothing reads it`
    );
  }
});

test("ISS-5820/ISS-6006: the retired session-detail gates are gone from a future generic flag surface", () => {
  for (const retiredKey of [
    "session-timeline-jump-feedback",
    "sessions-cache-write-ttl",
  ]) {
    assert.equal(
      FEATURE_FLAGS.find((f) => f.key === retiredKey),
      undefined,
      `${retiredKey} must not be offered in a future generic flag surface: nothing reads it`
    );
  }
});

for (const [desktopKey, sharedLiteral] of [
  [
    DESKTOP_BRANCH_TIMELINE_COST_FALLBACK_MARKER_FEATURE_FLAG_KEY,
    "branch-timeline-cost-fallback-marker",
  ],
  [
    DESKTOP_SESSION_METRIC_POPULATION_DISCLOSURE_FEATURE_FLAG_KEY,
    "session-metric-population-disclosure",
  ],
  [
    DESKTOP_SESSION_TIMELINE_SYNTHESIZED_COST_FEATURE_FLAG_KEY,
    "session-timeline-synthesized-cost",
  ],
  [
    DESKTOP_SESSION_TRACE_EVIDENCE_DISCLOSURE_FEATURE_FLAG_KEY,
    "session-trace-evidence-disclosure",
  ],
] as const) {
  test(`${desktopKey} is a Labs flag, default OFF, and round-trips through getFlag/setFlag`, () => {
    assert.equal(desktopKey, sharedLiteral);

    const def = FEATURE_FLAGS.find((f) => f.key === desktopKey);
    assert.ok(def, "flag must be registered in FEATURE_FLAGS");
    assert.equal(def.default, false, "flag must default OFF");
    assert.equal(def.category, "Labs");
    assert.notEqual(
      def.hiddenFromLabs,
      true,
      "flag must remain an exposed Labs gate"
    );

    const store = makeFeatureFlagStore();
    assert.equal(store.getFlag(desktopKey as FlagKey), false);
    store.setFlag(desktopKey as FlagKey, true);
    assert.equal(store.getFlag(desktopKey as FlagKey), true);
  });
}

test("ISS-6954: branch-detail-metric-honesty is a Labs flag, default OFF, and round-trips through getFlag/setFlag", () => {
  assert.equal(
    BRANCH_DETAIL_METRIC_HONESTY_FLAG_KEY,
    "branch-detail-metric-honesty"
  );

  const def = FEATURE_FLAGS.find(
    (f) => f.key === BRANCH_DETAIL_METRIC_HONESTY_FLAG_KEY
  );
  assert.ok(def, "flag must be registered in FEATURE_FLAGS");
  assert.equal(def.default, false, "flag must default OFF");
  assert.equal(def.category, "Labs");
  assert.notEqual(
    def.hiddenFromLabs,
    true,
    "flag must remain an exposed Labs gate"
  );

  const store = makeFeatureFlagStore();
  const key = BRANCH_DETAIL_METRIC_HONESTY_FLAG_KEY as FlagKey;
  assert.equal(store.getFlag(key), false);
  store.setFlag(key, true);
  assert.equal(store.getFlag(key), true);
});
