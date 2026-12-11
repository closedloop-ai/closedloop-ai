import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, test } from "vitest";
import {
  runSettingsMigrations,
  type SettingsMigrationTarget,
} from "../src/main/settings/settings-migrations.js";
import { SettingsStore } from "../src/main/settings/settings-store.js";
import {
  DEFAULT_AUTH_API_ORIGIN,
  DEFAULT_DESKTOP_SETTINGS,
} from "../src/shared/contracts.js";

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("constructor deletes stale allowedDirectories key from persisted store", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "settings-migration-"));
  tempDirs.push(tmpDir);

  const storeName = "test-settings";
  fs.writeFileSync(
    path.join(tmpDir, `${storeName}.json`),
    JSON.stringify({
      allowedDirectories: ["/old/path"],
      sandboxBaseDirectory: "/Users/test/Source",
    })
  );

  const store = new SettingsStore({ cwd: tmpDir, name: storeName });
  const all = store.getAll();

  assert.equal(
    "allowedDirectories" in all,
    false,
    "allowedDirectories should be removed from getAll()"
  );
  assert.equal(
    all.sandboxBaseDirectory,
    "/Users/test/Source",
    "other settings should be preserved"
  );
});

test("constructor does not error when allowedDirectories key is absent", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "settings-migration-"));
  tempDirs.push(tmpDir);

  const storeName = "test-settings-clean";
  fs.writeFileSync(
    path.join(tmpDir, `${storeName}.json`),
    JSON.stringify({ sandboxBaseDirectory: "/Users/test/Source" })
  );

  const store = new SettingsStore({ cwd: tmpDir, name: storeName });
  const all = store.getAll();

  assert.equal("allowedDirectories" in all, false);
  assert.equal(all.sandboxBaseDirectory, "/Users/test/Source");
});

test("constructor deletes stale read-source-indicator key from persisted store", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "settings-migration-"));
  tempDirs.push(tmpDir);

  const storeName = "test-settings-read-source";
  fs.writeFileSync(
    path.join(tmpDir, `${storeName}.json`),
    JSON.stringify({
      "read-source-indicator": true,
      sandboxBaseDirectory: "/Users/test/Source",
    })
  );

  const store = new SettingsStore({ cwd: tmpDir, name: storeName });
  const all = store.getAll();

  assert.equal(
    "read-source-indicator" in all,
    false,
    "read-source-indicator should be removed from getAll()"
  );
  assert.equal(
    all.sandboxBaseDirectory,
    "/Users/test/Source",
    "other settings should be preserved"
  );
});

test("constructor deletes the removed branches-hide-cruft key from persisted store (FEA-4004)", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "settings-migration-"));
  tempDirs.push(tmpDir);

  const storeName = "test-settings-branches-hide-cruft";
  fs.writeFileSync(
    path.join(tmpDir, `${storeName}.json`),
    JSON.stringify({
      "branches-hide-cruft": true,
      sandboxBaseDirectory: "/Users/test/Source",
    })
  );

  const store = new SettingsStore({ cwd: tmpDir, name: storeName });
  const all = store.getAll();

  assert.equal(
    "branches-hide-cruft" in all,
    false,
    "branches-hide-cruft should be removed from getAll()"
  );
  assert.equal(
    all.sandboxBaseDirectory,
    "/Users/test/Source",
    "other settings should be preserved"
  );
});

test("constructor deletes the retired desktopFirstPartyAuthEnabled key from persisted store (FEA-4133)", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "settings-migration-"));
  tempDirs.push(tmpDir);

  const storeName = "test-settings-first-party-auth";
  fs.writeFileSync(
    path.join(tmpDir, `${storeName}.json`),
    JSON.stringify({
      desktopFirstPartyAuthEnabled: false,
      sandboxBaseDirectory: "/Users/test/Source",
    })
  );

  const store = new SettingsStore({ cwd: tmpDir, name: storeName });
  const all = store.getAll();

  assert.equal(
    "desktopFirstPartyAuthEnabled" in all,
    false,
    "desktopFirstPartyAuthEnabled should be removed from getAll()"
  );
  assert.equal(
    all.sandboxBaseDirectory,
    "/Users/test/Source",
    "other settings should be preserved"
  );
});

test("constructor deletes the retired session-comments-rail-collapse key from persisted store (FEA-4002)", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "settings-migration-"));
  tempDirs.push(tmpDir);

  const storeName = "test-settings-comments-rail-collapse";
  fs.writeFileSync(
    path.join(tmpDir, `${storeName}.json`),
    JSON.stringify({
      "session-comments-rail-collapse": true,
      sandboxBaseDirectory: "/Users/test/Source",
    })
  );

  const store = new SettingsStore({ cwd: tmpDir, name: storeName });
  const all = store.getAll();

  assert.equal(
    "session-comments-rail-collapse" in all,
    false,
    "session-comments-rail-collapse should be removed from getAll()"
  );
  assert.equal(
    all.sandboxBaseDirectory,
    "/Users/test/Source",
    "other settings should be preserved"
  );
});

test("constructor deletes the retired pack-extended-content-kinds key from persisted store (FEA-4132)", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "settings-migration-"));
  tempDirs.push(tmpDir);

  const storeName = "test-settings-pack-extended-content-kinds";
  fs.writeFileSync(
    path.join(tmpDir, `${storeName}.json`),
    JSON.stringify({
      "pack-extended-content-kinds": true,
      sandboxBaseDirectory: "/Users/test/Source",
    })
  );

  const store = new SettingsStore({ cwd: tmpDir, name: storeName });
  const all = store.getAll();

  assert.equal(
    "pack-extended-content-kinds" in all,
    false,
    "pack-extended-content-kinds should be removed from getAll()"
  );
  assert.equal(
    all.sandboxBaseDirectory,
    "/Users/test/Source",
    "other settings should be preserved"
  );
});

test("constructor deletes the retired honest-sync-copy key from persisted store (ISS-5348)", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "settings-migration-"));
  tempDirs.push(tmpDir);

  const storeName = "test-settings-honest-sync-copy";
  fs.writeFileSync(
    path.join(tmpDir, `${storeName}.json`),
    JSON.stringify({
      "honest-sync-copy": true,
      sandboxBaseDirectory: "/Users/test/Source",
    })
  );

  const store = new SettingsStore({ cwd: tmpDir, name: storeName });
  const all = store.getAll();

  assert.equal(
    "honest-sync-copy" in all,
    false,
    "honest-sync-copy should be removed from getAll()"
  );
  assert.equal(
    all.sandboxBaseDirectory,
    "/Users/test/Source",
    "other settings should be preserved"
  );
});

test("migration: pre-authApiOrigin install replaces the relay URL in apiOrigin with the default", () => {
  const tmpDir = fs.mkdtempSync(
    path.join(os.tmpdir(), "settings-migration-relay-")
  );
  tempDirs.push(tmpDir);

  const storeName = "test-settings-pre-auth";
  fs.writeFileSync(
    path.join(tmpDir, `${storeName}.json`),
    JSON.stringify({ apiOrigin: "https://relay.example.test" })
  );

  const store = new SettingsStore({ cwd: tmpDir, name: storeName });
  const all = store.getAll();

  assert.equal(
    all.apiOrigin,
    DEFAULT_AUTH_API_ORIGIN,
    "apiOrigin should be the default REST API origin"
  );
  assert.equal("relayOrigin" in all, false);
  assert.equal(
    "authApiOrigin" in all,
    false,
    "authApiOrigin should not be present"
  );
});

test("migration: intermediate build promotes authApiOrigin → apiOrigin", () => {
  const tmpDir = fs.mkdtempSync(
    path.join(os.tmpdir(), "settings-migration-intermediate-")
  );
  tempDirs.push(tmpDir);

  const storeName = "test-settings-intermediate";
  fs.writeFileSync(
    path.join(tmpDir, `${storeName}.json`),
    JSON.stringify({
      apiOrigin: "https://relay.example.test",
      authApiOrigin: "https://api.example.test",
    })
  );

  const store = new SettingsStore({ cwd: tmpDir, name: storeName });
  const all = store.getAll();

  assert.equal(
    all.apiOrigin,
    "https://api.example.test",
    "apiOrigin should be the sentinel REST API URL"
  );
  assert.equal("relayOrigin" in all, false);
  assert.equal(
    "authApiOrigin" in all,
    false,
    "authApiOrigin should be deleted after migration"
  );
});

test("migration: a boot interrupted after promoting authApiOrigin keeps it on the next boot (ISS-14040)", () => {
  const backing: Record<string, unknown> = {
    apiOrigin: "https://relay.example.test",
    authApiOrigin: "https://api.example.test",
  };
  const interruptedBoot = makeInMemoryMigrationTarget(backing, "authApiOrigin");
  assert.throws(() => runSettingsMigrations(interruptedBoot));
  assert.equal("authApiOrigin" in backing, false);

  runSettingsMigrations(makeInMemoryMigrationTarget(backing));

  assert.equal(backing.apiOrigin, "https://api.example.test");
});

test("migration: fresh install applies defaults", () => {
  const tmpDir = fs.mkdtempSync(
    path.join(os.tmpdir(), "settings-migration-fresh-")
  );
  tempDirs.push(tmpDir);

  const storeName = "test-settings-fresh";
  fs.writeFileSync(path.join(tmpDir, `${storeName}.json`), JSON.stringify({}));

  const store = new SettingsStore({ cwd: tmpDir, name: storeName });
  const all = store.getAll();

  assert.equal("relayOrigin" in all, false);
  assert.equal(
    all.apiOrigin,
    DEFAULT_DESKTOP_SETTINGS.apiOrigin,
    "apiOrigin should be the default REST API origin"
  );
  assert.equal(
    all.planExtractionEnabled,
    false,
    "plan extraction should default off"
  );
  assert.equal(
    "authApiOrigin" in all,
    false,
    "no stale authApiOrigin key should be present"
  );
});

test("plan extraction enablement persists across settings store reloads", () => {
  const tmpDir = fs.mkdtempSync(
    path.join(os.tmpdir(), "settings-plan-extraction-")
  );
  tempDirs.push(tmpDir);

  const storeName = "test-plan-extraction";
  const store = new SettingsStore({ cwd: tmpDir, name: storeName });
  store.update({
    planExtractionEnabled: true,
    sandboxBaseDirectory: "/Users/test/Source",
  });

  const reloaded = new SettingsStore({ cwd: tmpDir, name: storeName });
  const all = reloaded.getAll();

  assert.equal(all.planExtractionEnabled, true);
  assert.equal(all.sandboxBaseDirectory, "/Users/test/Source");
});

test("partial settings update preserves plan extraction enablement", () => {
  const tmpDir = fs.mkdtempSync(
    path.join(os.tmpdir(), "settings-plan-extraction-partial-")
  );
  tempDirs.push(tmpDir);

  const store = new SettingsStore({
    cwd: tmpDir,
    name: "test-plan-extraction-partial",
  });
  store.update({
    planExtractionEnabled: true,
    sandboxBaseDirectory: "/Users/test/Source",
  });
  store.update({ verboseLogging: true });

  const all = store.getAll();

  assert.equal(all.planExtractionEnabled, true);
  assert.equal(all.sandboxBaseDirectory, "/Users/test/Source");
  assert.equal(all.verboseLogging, true);
});

test("migration: an install that stored relayOrigin drops it and keeps apiOrigin across reboots (ISS-14040)", () => {
  const tmpDir = fs.mkdtempSync(
    path.join(os.tmpdir(), "settings-migration-relay-origin-")
  );
  tempDirs.push(tmpDir);

  const storeName = "test-settings-relay-origin";
  const filePath = path.join(tmpDir, `${storeName}.json`);
  fs.writeFileSync(
    filePath,
    JSON.stringify({
      relayOrigin: "https://relay.example.test",
      apiOrigin: "https://api.example.test",
    })
  );

  for (const store of [
    new SettingsStore({ cwd: tmpDir, name: storeName }),
    new SettingsStore({ cwd: tmpDir, name: storeName }),
  ]) {
    const all = store.getAll();
    assert.equal(all.apiOrigin, "https://api.example.test");
    assert.equal("relayOrigin" in all, false);
    assert.equal("authApiOrigin" in all, false);
  }
  const persisted: Record<string, unknown> = JSON.parse(
    fs.readFileSync(filePath, "utf8")
  );
  assert.equal("relayOrigin" in persisted, false);
});

test("migration: saved profiles with and without relayOrigin both load, and the stored key is dropped (ISS-14040)", () => {
  const tmpDir = fs.mkdtempSync(
    path.join(os.tmpdir(), "settings-migration-profile-relay-origin-")
  );
  tempDirs.push(tmpDir);

  const storeName = "test-settings-profile-relay-origin";
  const filePath = path.join(tmpDir, `${storeName}.json`);
  const legacyProfile = {
    id: "legacy-profile",
    name: "Legacy",
    relayOrigin: "https://relay.example.test",
    apiOrigin: "https://api.example.test",
    webAppOrigin: "https://app.example.test",
  };
  const currentProfile = {
    id: "current-profile",
    name: "Current",
    apiOrigin: "https://api.other.test",
    webAppOrigin: "https://app.other.test",
  };
  fs.writeFileSync(
    filePath,
    JSON.stringify({
      apiOrigin: "https://api.example.test",
      activeConfigId: legacyProfile.id,
      savedConfigs: [legacyProfile, currentProfile],
    })
  );

  const store = new SettingsStore({ cwd: tmpDir, name: storeName });
  const configs = store.listConfigs();

  assert.deepEqual(
    configs.map((config) => config.id),
    [legacyProfile.id, currentProfile.id]
  );
  for (const config of configs) {
    assert.equal(Object.hasOwn(config, "relayOrigin"), false);
  }
  assert.equal(store.getActiveConfig()?.apiOrigin, legacyProfile.apiOrigin);
  const persisted: { savedConfigs: Record<string, unknown>[] } = JSON.parse(
    fs.readFileSync(filePath, "utf8")
  );
  assert.equal(
    persisted.savedConfigs.some((config) => "relayOrigin" in config),
    false
  );
});

test("onboardingPopupDismissedPermanent defaults to false for existing installs", () => {
  const tmpDir = fs.mkdtempSync(
    path.join(os.tmpdir(), "settings-onboarding-popup-default-")
  );
  tempDirs.push(tmpDir);

  const storeName = "test-settings-popup-default";
  fs.writeFileSync(
    path.join(tmpDir, `${storeName}.json`),
    JSON.stringify({
      sandboxBaseDirectory: "/Users/test/Source",
      onboardingCompleted: true,
    })
  );

  const store = new SettingsStore({ cwd: tmpDir, name: storeName });

  assert.equal(store.getOnboardingPopupDismissedPermanent(), false);
  assert.equal(store.getAll().onboardingPopupDismissedPermanent, false);
});

test("setOnboardingPopupDismissedPermanent persists across new SettingsStore instances", () => {
  const tmpDir = fs.mkdtempSync(
    path.join(os.tmpdir(), "settings-onboarding-popup-persist-")
  );
  tempDirs.push(tmpDir);

  const storeName = "test-settings-popup-persist";
  const store = new SettingsStore({ cwd: tmpDir, name: storeName });
  store.setOnboardingPopupDismissedPermanent(true);

  const reopened = new SettingsStore({ cwd: tmpDir, name: storeName });
  assert.equal(reopened.getOnboardingPopupDismissedPermanent(), true);
});

test("dashboardWelcomeSeen defaults to false for existing installs", () => {
  const tmpDir = fs.mkdtempSync(
    path.join(os.tmpdir(), "settings-dashboard-welcome-default-")
  );
  tempDirs.push(tmpDir);

  const storeName = "test-settings-dashboard-welcome-default";
  fs.writeFileSync(
    path.join(tmpDir, `${storeName}.json`),
    JSON.stringify({
      sandboxBaseDirectory: "/Users/test/Source",
      onboardingCompleted: true,
    })
  );

  const store = new SettingsStore({ cwd: tmpDir, name: storeName });

  assert.equal(store.getDashboardWelcomeSeen(), false);
  assert.equal(store.getAll().dashboardWelcomeSeen, false);
});

test("setDashboardWelcomeSeen persists across new SettingsStore instances", () => {
  const tmpDir = fs.mkdtempSync(
    path.join(os.tmpdir(), "settings-dashboard-welcome-persist-")
  );
  tempDirs.push(tmpDir);

  const storeName = "test-settings-dashboard-welcome-persist";
  const store = new SettingsStore({ cwd: tmpDir, name: storeName });
  store.setDashboardWelcomeSeen(true);

  const reopened = new SettingsStore({ cwd: tmpDir, name: storeName });
  assert.equal(reopened.getDashboardWelcomeSeen(), true);
});

test("FEA-3462: explicit tier choice is never overridden by reconciliation", () => {
  for (const tier of ["local", "metadata", "full"] as const) {
    const tmpDir = fs.mkdtempSync(
      path.join(os.tmpdir(), `settings-explicit-tier-${tier}-`)
    );
    tempDirs.push(tmpDir);

    const storeName = "test-explicit-tier";
    fs.writeFileSync(
      path.join(tmpDir, `${storeName}.json`),
      JSON.stringify({ onboardingCompleted: true, syncObservabilityTier: tier })
    );

    const store = new SettingsStore({ cwd: tmpDir, name: storeName });
    assert.equal(
      store.getSyncObservabilityTier(),
      tier,
      `explicit '${tier}' choice must be preserved`
    );
  }
});

test("FEA-3462: an install with no prior sync state is not reconciled (tier stays null)", () => {
  const tmpDir = fs.mkdtempSync(
    path.join(os.tmpdir(), "settings-not-onboarded-tier-")
  );
  tempDirs.push(tmpDir);

  const storeName = "test-not-onboarded-tier";
  fs.writeFileSync(
    path.join(tmpDir, `${storeName}.json`),
    JSON.stringify({ sandboxBaseDirectory: "/Users/test/Source" })
  );

  const store = new SettingsStore({ cwd: tmpDir, name: storeName });
  assert.equal(
    store.getSyncObservabilityTier(),
    null,
    "an install with no prior sync state must stay in the not-yet-consented gate"
  );
});

test("constructor deletes the retired Routines and Audit Bot keys from persisted store (PRD-797 Q-004)", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "settings-migration-"));
  tempDirs.push(tmpDir);

  const storeName = "test-settings-prd797-retired-keys";
  fs.writeFileSync(
    path.join(tmpDir, `${storeName}.json`),
    JSON.stringify({ routines: true, scheduledTasks: true, auditBot: true })
  );

  const store = new SettingsStore({ cwd: tmpDir, name: storeName });
  const all = store.getAll();

  for (const key of ["routines", "scheduledTasks", "auditBot"]) {
    assert.equal(key in all, false, `${key} should be removed from getAll()`);
  }
});

function makeInMemoryMigrationTarget(
  backing: Record<string, unknown>,
  crashAfterDeleting?: string
): SettingsMigrationTarget {
  const rawStore = {
    get store() {
      return { ...backing };
    },
    get(key: string, defaultValue?: unknown) {
      return key in backing ? backing[key] : defaultValue;
    },
    set(keyOrValues: string | Record<string, unknown>, value?: unknown) {
      Object.assign(
        backing,
        typeof keyOrValues === "string" ? { [keyOrValues]: value } : keyOrValues
      );
    },
    delete(key: string) {
      Reflect.deleteProperty(backing, key);
      if (key === crashAfterDeleting) {
        throw new Error("simulated crash mid-migration");
      }
    },
  };
  return {
    rawStore,
    getFlag: (key: string) => backing[key] === true,
    setFlag: (key: string, flagValue: boolean) => {
      backing[key] = flagValue;
    },
    getSyncObservabilityTier: () => null,
    getSavedConfigs: () =>
      Array.isArray(backing.savedConfigs) ? backing.savedConfigs : [],
    setSavedConfigs: (configs: unknown[]) => {
      backing.savedConfigs = configs;
    },
  } as unknown as SettingsMigrationTarget;
}
