import assert from "node:assert/strict";
import { RECOMMENDED_DATA_SYNC_LEVEL } from "@repo/api/src/types/data-sync-level";
import { afterEach, test } from "vitest";
import { DEFAULT_DESKTOP_SETTINGS } from "../src/shared/contracts.js";
import { dataSyncLevelToBooleans } from "../src/shared/data-sync-level.js";
import { FEATURE_FLAGS, type FlagKey } from "../src/shared/feature-flags.js";
import {
  DESKTOP_COLLECT_CLAUDE_ENABLED_FEATURE_FLAG_KEY,
  DESKTOP_COLLECT_COPILOT_ENABLED_FEATURE_FLAG_KEY,
  DESKTOP_COLLECT_CURSOR_ENABLED_FEATURE_FLAG_KEY,
  DESKTOP_COLLECT_GROK_ENABLED_FEATURE_FLAG_KEY,
} from "../src/shared/feature-flags-collection.js";
import {
  cleanupFeatureFlagStores,
  makeFeatureFlagStore,
  makeFeatureFlagStoreDir,
  openFeatureFlagStore,
} from "./feature-flags-store-fixture.js";

afterEach(cleanupFeatureFlagStores);

test("ISS-6544: the enumeration every gate below walks is non-vacuous", () => {
  assert.ok(
    FEATURE_FLAGS.length > 0,
    "FEATURE_FLAGS is empty — every per-flag assertion in this file passes vacuously"
  );
  const keys = FEATURE_FLAGS.map((def) => def.key);
  assert.equal(
    new Set(keys).size,
    keys.length,
    "FEATURE_FLAGS contains duplicate keys — the later definition wins in every by-key lookup, so one flag's plumbing is checked twice and the other's not at all"
  );
});

test("ISS-6544: every registered flag carries a DEFAULT_DESKTOP_SETTINGS default equal to its registry default", () => {
  const defaults = DEFAULT_DESKTOP_SETTINGS as Record<string, unknown>;
  const missing: string[] = [];
  const disagreeing: string[] = [];

  for (const def of FEATURE_FLAGS) {
    if (!Object.hasOwn(defaults, def.key)) {
      missing.push(def.key);
      continue;
    }
    if (defaults[def.key] !== def.default) {
      disagreeing.push(
        `${def.key} (registry ${def.default}, defaults ${String(defaults[def.key])})`
      );
    }
  }

  assert.deepEqual(
    missing,
    [],
    `Registered flags with no DEFAULT_DESKTOP_SETTINGS entry: ${missing.join(", ")}. Add a DesktopSettings member AND a DEFAULT_DESKTOP_SETTINGS entry in apps/desktop/src/shared/contracts.ts — without both, getAll() reports undefined for the key rather than the closed default.`
  );
  assert.deepEqual(
    disagreeing,
    [],
    `Flags whose persisted default disagrees with their registry default: ${disagreeing.join(", ")}. The two must match or getFlag() and getAll() answer differently for the same flag.`
  );
});

const FlagKeyAllowedToShipOpen = {
  CollectClaude: DESKTOP_COLLECT_CLAUDE_ENABLED_FEATURE_FLAG_KEY,
  CollectCursor: DESKTOP_COLLECT_CURSOR_ENABLED_FEATURE_FLAG_KEY,
  CollectCopilot: DESKTOP_COLLECT_COPILOT_ENABLED_FEATURE_FLAG_KEY,
  CollectGrok: DESKTOP_COLLECT_GROK_ENABLED_FEATURE_FLAG_KEY,
  CloudConnection: "cloudConnectionEnabled",
} as const;
type FlagKeyAllowedToShipOpen =
  (typeof FlagKeyAllowedToShipOpen)[keyof typeof FlagKeyAllowedToShipOpen];

const KEYS_ALLOWED_TO_SHIP_OPEN: ReadonlySet<FlagKeyAllowedToShipOpen> =
  new Set(Object.values(FlagKeyAllowedToShipOpen));

test("ISS-6544 / ISS-4779: every flag outside the named exemptions is closed by default", () => {
  const open = FEATURE_FLAGS.filter(
    (def) =>
      !KEYS_ALLOWED_TO_SHIP_OPEN.has(def.key as FlagKeyAllowedToShipOpen) &&
      def.default !== false
  ).map((def) => `${def.key} (${def.category})`);

  assert.deepEqual(
    open,
    [],
    `Flags that do not default OFF: ${open.join(", ")}. ISS-4779 requires a toggle to ship closed. If one of these is a deliberate operational default rather than a dark-launched treatment, add its KEY to FlagKeyAllowedToShipOpen in this file — the exemption is per key, so belonging to an already-exempt category is not enough.`
  );

  // An exemption for a key that is no longer registered is a live licence for
  const registeredKeys = new Set(FEATURE_FLAGS.map((def) => def.key));
  const stale = Object.values(FlagKeyAllowedToShipOpen).filter(
    (key) => !registeredKeys.has(key)
  );
  assert.deepEqual(
    stale,
    [],
    `FlagKeyAllowedToShipOpen exempts keys that are not in the registry: ${stale.join(", ")}. Remove them — a dangling exemption silently pre-approves the next flag registered under the same key.`
  );
});

test("ISS-6544 / ISS-4779: every key exempted from closed-by-default is hidden from Labs", () => {
  const exposed = FEATURE_FLAGS.filter(
    (def) =>
      KEYS_ALLOWED_TO_SHIP_OPEN.has(def.key as FlagKeyAllowedToShipOpen) &&
      def.hiddenFromLabs !== true
  ).map((def) => `${def.key} (${def.category})`);

  assert.deepEqual(
    exposed,
    [],
    `Keys exempted from closed-by-default that are NOT hiddenFromLabs: ${exposed.join(", ")}. The exemption in FlagKeyAllowedToShipOpen rests on each key having a dedicated surface and staying out of the generic flag surface; without hiddenFromLabs the flag renders as an ON-by-default flag toggle, which is exactly what ISS-4779 forbids. Either restore hiddenFromLabs or drop the key from the exemption and ship it closed.`
  );
});

test("ISS-6544: getAll() reports a boolean for every registered flag on a fresh profile", () => {
  const store = makeFeatureFlagStore();
  const all = store.getAll() as Record<string, unknown>;
  const unspecified = FEATURE_FLAGS.filter(
    (def) => typeof all[def.key] !== "boolean"
  ).map((def) => `${def.key} (${String(all[def.key])})`);

  assert.deepEqual(
    unspecified,
    [],
    `getAll() did not report a boolean for: ${unspecified.join(", ")}. A flag missing from DesktopSettings/DEFAULT_DESKTOP_SETTINGS reads as undefined here — unspecified, not closed.`
  );
});

const FIRST_LAUNCH_SEEDED_FLAGS: Record<string, unknown> =
  dataSyncLevelToBooleans(RECOMMENDED_DATA_SYNC_LEVEL);

test("ISS-6544: every registered flag round-trips through getFlag/setFlag", () => {
  const store = makeFeatureFlagStore();
  const broken: string[] = [];

  for (const def of FEATURE_FLAGS) {
    const seeded = FIRST_LAUNCH_SEEDED_FLAGS[def.key];
    const expected = typeof seeded === "boolean" ? seeded : def.default;
    if (store.getFlag(def.key as FlagKey) !== expected) {
      broken.push(`${def.key}: getFlag did not resolve its fresh-store value`);
      continue;
    }
    store.setFlag(def.key as FlagKey, !expected);
    if (store.getFlag(def.key as FlagKey) !== !expected) {
      broken.push(`${def.key}: setFlag did not round-trip`);
    }
  }

  assert.deepEqual(broken, [], broken.join("; "));
});

test("ISS-6544: a user's opt-in to any registered flag survives a relaunch", () => {
  const nonDurable: string[] = [];

  for (const def of FEATURE_FLAGS) {
    const dir = makeFeatureFlagStoreDir();
    const first = openFeatureFlagStore(dir);
    const seededValue = FIRST_LAUNCH_SEEDED_FLAGS[def.key];
    const optIn = !(typeof seededValue === "boolean"
      ? seededValue
      : def.default);
    first.setFlag(def.key as FlagKey, optIn);
    const second = openFeatureFlagStore(dir);
    if (second.getFlag(def.key as FlagKey) !== optIn) {
      nonDurable.push(def.key);
    }
  }

  assert.deepEqual(
    nonDurable,
    [],
    `Flags whose persisted value did not survive a relaunch: ${nonDurable.join(", ")}. A registered flag must not also appear in RETIRED_LABS_SETTING_KEYS — the boot sweep deletes it on every launch.`
  );
});
