import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, test } from "vitest";
import { SettingsStore } from "../src/main/settings/settings-store.js";
import { syncTierAllowsSessionMetadata } from "../src/shared/contracts.js";
import { consentTierForOrg } from "../src/shared/sync-consent.js";
import { E2E_DESKTOP_SETTINGS_SEED } from "./e2e/helpers/e2e-desktop-settings-seed.js";

const STORE_NAME = "desktop-settings";

const SPEC_ORGANIZATION_ID = "org_e2e_spec";

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("the E2E seed's consent answer survives the boot migrations and permits a cloud read", () => {
  const store = bootStoreWithE2eSeed();

  const record = store.getSyncConsentRecord();
  assert.equal(
    record.tier,
    "full",
    "the seeded consent tier must survive the legacy-profile re-derivation"
  );
  assert.equal(
    record.bound,
    false,
    "the seed writes no syncConsentOrganizationId, so the answer stays unbound and covers any org"
  );

  assert.equal(
    syncTierAllowsSessionMetadata(
      consentTierForOrg(record, SPEC_ORGANIZATION_ID)
    ),
    true,
    "an authenticated, online spec must resolve to the cloud read source"
  );
});

test("the E2E seed keeps the upload lanes shut after the boot migrations", () => {
  const store = bootStoreWithE2eSeed();

  assert.equal(
    store.getFlag("cloudConnectionEnabled"),
    false,
    "the seed permits the cloud READ; it must not open the upload connection"
  );
  assert.equal(
    store.getFlag("transcriptSyncEnabled"),
    false,
    "no transcript lane may open from a seed that never asked for one"
  );
  assert.equal(store.getDataSyncLevel(), "off");
});

test("relaunching against the migrated profile leaves the consent answer intact", () => {
  const userDataDir = makeUserDataDir();
  writeE2eSeed(userDataDir);
  new SettingsStore({ cwd: userDataDir, name: STORE_NAME });

  const relaunched = new SettingsStore({ cwd: userDataDir, name: STORE_NAME });
  assert.equal(relaunched.getSyncConsentRecord().tier, "full");
  assert.equal(relaunched.getFlag("cloudConnectionEnabled"), false);
});

test("an explicitly null tier is not grandfathered into consent by the same seed shape", () => {
  const userDataDir = makeUserDataDir();
  writeSettings(userDataDir, {
    ...E2E_DESKTOP_SETTINGS_SEED,
    syncObservabilityTier: null,
  });
  const store = new SettingsStore({ cwd: userDataDir, name: STORE_NAME });

  const record = store.getSyncConsentRecord();
  assert.equal(record.tier, null);
  assert.equal(
    syncTierAllowsSessionMetadata(
      consentTierForOrg(record, SPEC_ORGANIZATION_ID)
    ),
    false
  );
});

function makeUserDataDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "e2e-seed-consent-"));
  tempDirs.push(dir);
  return dir;
}

function writeSettings(
  userDataDir: string,
  settings: Record<string, unknown>
): void {
  fs.writeFileSync(
    path.join(userDataDir, `${STORE_NAME}.json`),
    JSON.stringify(settings),
    "utf8"
  );
}

function writeE2eSeed(userDataDir: string): void {
  writeSettings(userDataDir, E2E_DESKTOP_SETTINGS_SEED);
}

function bootStoreWithE2eSeed(): SettingsStore {
  const userDataDir = makeUserDataDir();
  writeE2eSeed(userDataDir);
  return new SettingsStore({ cwd: userDataDir, name: STORE_NAME });
}
