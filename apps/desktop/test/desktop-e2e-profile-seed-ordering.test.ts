import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, test } from "vitest";
import { migrateLegacyUserDataDirectory } from "../src/main/lifecycle/userdata-migration.js";
import { E2E_FEATURE_FLAG_ASSIGNMENT_FILE } from "../src/shared/e2e-feature-flag-assignment-contract.js";
import { launchAuthenticatedDesktopApp } from "./e2e/helpers/authenticated-desktop-app.js";
import {
  DESKTOP_SETTINGS_FILE,
  type ElectronLauncher,
  launchDesktopApp,
  USER_DATA_DIR_ARG,
} from "./e2e/helpers/desktop-app.js";
import { E2E_DESKTOP_SYNC_CONSENT_SEED } from "./e2e/helpers/e2e-desktop-settings-seed.js";
import {
  createSyntheticInstall,
  DEFAULT_USER_DATA_DIR_NAME,
  INTACT_LIVE_PROFILE,
  LIVE_PROFILE_MOVED,
  liveProfileState,
  removeSyntheticInstalls,
} from "./helpers/synthetic-user-data-install.js";

const roots: string[] = [];

afterAll(() => {
  removeSyntheticInstalls(roots);
});

type SpawnedProfile = {
  userDataDir: string;
  entries: string[];
  settings: unknown;
};

function capturingLauncher(captured: SpawnedProfile[]): ElectronLauncher {
  return (launchOptions) => {
    const arg = (launchOptions?.args ?? []).find((value) =>
      value.startsWith(USER_DATA_DIR_ARG)
    );
    const userDataDir = arg?.slice(USER_DATA_DIR_ARG.length) ?? "";
    const settingsPath = path.join(userDataDir, DESKTOP_SETTINGS_FILE);
    captured.push({
      userDataDir,
      entries: fs.existsSync(userDataDir) ? fs.readdirSync(userDataDir) : [],
      settings: fs.existsSync(settingsPath)
        ? JSON.parse(fs.readFileSync(settingsPath, "utf8"))
        : null,
    });
    return Promise.reject(new Error("captured; no Electron was spawned"));
  };
}

function onlyProfile(captured: SpawnedProfile[]): SpawnedProfile {
  const [profile] = captured;
  if (captured.length !== 1 || !profile) {
    throw new Error(
      `the injected launcher should have been reached exactly once, saw ${captured.length}`
    );
  }
  if (profile.userDataDir === "") {
    throw new Error(
      `the launch carried no ${USER_DATA_DIR_ARG} argument, so it ran against the DEFAULT profile`
    );
  }
  return profile;
}

describe("the desktop e2e launch profile is never a migration target (ISS-8955)", () => {
  test("launchDesktopApp seeds the profile BEFORE Electron is spawned", async () => {
    const captured: SpawnedProfile[] = [];

    await assert.rejects(() =>
      launchDesktopApp({
        userDataPrefix: "iss-8955-seed-order-",
        launchElectron: capturingLauncher(captured),
      })
    );

    assert.ok(
      onlyProfile(captured).entries.includes(E2E_FEATURE_FLAG_ASSIGNMENT_FILE),
      "the launch profile was still unseeded when Electron was spawned, so the per-spec beforeLaunch has nothing to layer onto"
    );
  });

  test("the authenticated launcher spawns against a profile holding only its own seed, and the migration refuses it for being redirected", async () => {
    const captured: SpawnedProfile[] = [];
    const userDataDir = fs.mkdtempSync(
      path.join(os.tmpdir(), "iss-8955-auth-udd-")
    );
    roots.push(userDataDir);

    await assert.rejects(() =>
      launchAuthenticatedDesktopApp({
        userDataDir,
        launchElectron: capturingLauncher(captured),
      })
    );

    const spawned = onlyProfile(captured);
    assert.deepEqual(
      spawned.entries,
      [DESKTOP_SETTINGS_FILE],
      "the authenticated launcher spawned against a profile carrying state it did not seed, so the refusal below may not be the redirect guard's"
    );
    assert.deepEqual(
      spawned.settings,
      E2E_DESKTOP_SYNC_CONSENT_SEED,
      "the authenticated launcher's profile did not carry exactly its sync-consent seed when Electron was spawned"
    );

    const { appData, legacy } = createSyntheticInstall(roots);
    const result = migrateLegacyUserDataDirectory({
      appDataPath: appData,
      userDataPath: spawned.userDataDir,
      appName: DEFAULT_USER_DATA_DIR_NAME,
    });

    assert.deepEqual(
      liveProfileState(legacy),
      INTACT_LIVE_PROFILE,
      LIVE_PROFILE_MOVED
    );
    assert.equal(result, "skipped-user-data-redirected");
  });
});
