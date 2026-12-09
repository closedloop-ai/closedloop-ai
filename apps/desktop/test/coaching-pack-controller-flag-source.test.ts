import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, test } from "vitest";
import {
  createDesktopMainFeatureFlagAssignmentStore,
  publishDesktopMainFeatureFlagAssignmentStore,
} from "../src/main/auth/desktop-feature-flag-assignment.js";
import { createCoachingPackController } from "../src/main/packs/coaching-pack-controller.js";
import {
  DESKTOP_AGENT_COACHING_PACKS_FEATURE_FLAG_KEY,
  DESKTOP_AGENT_COACHING_TIPS_FEATURE_FLAG_KEY,
  type FlagKey,
} from "../src/shared/feature-flags.js";

const SUBJECT = "user-1";

function harness(assignmentFlags: Record<string, boolean>) {
  const settings: Record<string, boolean> = {};
  const getFlagCalls: string[] = [];
  const controller = createCoachingPackController({
    getFlag: (key: FlagKey) => {
      getFlagCalls.push(key);
      return settings[key] === true;
    },
    getUserDataDir: () => mkdtempSync(path.join(tmpdir(), "coaching-")),
  });
  const store = createDesktopMainFeatureFlagAssignmentStore({
    fetchAssignment: () =>
      Promise.resolve({
        userId: SUBJECT,
        resolved: true,
        flags: assignmentFlags,
      }),
    retryDelaysMs: [],
  });
  publishDesktopMainFeatureFlagAssignmentStore(store);
  return { controller, store, settings, getFlagCalls };
}

afterEach(() => {
  publishDesktopMainFeatureFlagAssignmentStore(null);
});

describe("coaching flag sources (ISS-8792)", () => {
  test("tips follow the ASSIGNMENT, not the persisted setting", async () => {
    const { controller, store, settings, getFlagCalls } = harness({
      [DESKTOP_AGENT_COACHING_TIPS_FEATURE_FLAG_KEY]: true,
    });
    settings[DESKTOP_AGENT_COACHING_TIPS_FEATURE_FLAG_KEY] = false;
    await store.resolveFor(SUBJECT);

    assert.equal(controller.isTipsEnabled(), true);
    assert.equal(
      getFlagCalls.includes(DESKTOP_AGENT_COACHING_TIPS_FEATURE_FLAG_KEY),
      false
    );
  });

  test("tips close when the account's verdict closes, whatever the setting says", async () => {
    const { controller, store, settings } = harness({});
    settings[DESKTOP_AGENT_COACHING_TIPS_FEATURE_FLAG_KEY] = true;
    await store.resolveFor(SUBJECT);

    assert.equal(controller.isTipsEnabled(), false);
  });

  test("tips are CLOSED while no verdict has arrived", () => {
    const { controller, settings } = harness({
      [DESKTOP_AGENT_COACHING_TIPS_FEATURE_FLAG_KEY]: true,
    });
    settings[DESKTOP_AGENT_COACHING_TIPS_FEATURE_FLAG_KEY] = true;

    assert.equal(controller.isTipsEnabled(), false);
  });

  test("packs still read the persisted SETTING, nested inside tips", async () => {
    const { controller, store, settings, getFlagCalls } = harness({
      [DESKTOP_AGENT_COACHING_TIPS_FEATURE_FLAG_KEY]: true,
    });
    await store.resolveFor(SUBJECT);

    settings[DESKTOP_AGENT_COACHING_PACKS_FEATURE_FLAG_KEY] = false;
    assert.equal(controller.isPacksEnabled(), false);

    settings[DESKTOP_AGENT_COACHING_PACKS_FEATURE_FLAG_KEY] = true;
    assert.equal(controller.isPacksEnabled(), true);
    assert.equal(
      getFlagCalls.includes(DESKTOP_AGENT_COACHING_PACKS_FEATURE_FLAG_KEY),
      true
    );
  });
});
