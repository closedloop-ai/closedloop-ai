import assert from "node:assert/strict";
import type { ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DataSyncLevel } from "@repo/api/src/types/data-sync-level";
import { afterAll, afterEach, test } from "vitest";
import { SettingsStore } from "../src/main/settings/settings-store.js";
import { syncTierAllowsSessionMetadata } from "../src/shared/contracts.js";
import { consentTierForOrg } from "../src/shared/sync-consent.js";
import { launchAuthenticatedDesktopApp } from "./e2e/helpers/authenticated-desktop-app.js";
import { succeedingElectronLauncher } from "./support/electron-launcher-stub.js";

const STORE_NAME = "desktop-settings";
const SPEC_ORGANIZATION_ID = "org_e2e_spec";

const spawnedChildren: ChildProcess[] = [];
const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

afterAll(() => {
  for (const child of spawnedChildren) {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill("SIGKILL");
    }
  }
});

test("the authenticated launcher's profile permits the cloud read", async () => {
  const userDataDir = makeUserDataDir();

  await launchAndClose(userDataDir);

  const record = bootStore(userDataDir).getSyncConsentRecord();
  assert.equal(
    record.tier,
    "full",
    "the launcher must record the consent answer, not leave it to be inferred"
  );
  assert.equal(
    record.bound,
    false,
    "the answer is seeded without syncConsentOrganizationId, so it covers any org"
  );
  assert.equal(
    syncTierAllowsSessionMetadata(
      consentTierForOrg(record, SPEC_ORGANIZATION_ID)
    ),
    true,
    "an authenticated, online spec must resolve to the cloud read source"
  );
});

test("the answer survives the seed-then-relaunch sequence the specs use", async () => {
  const userDataDir = makeUserDataDir();

  await launchAndClose(userDataDir);
  bootStore(userDataDir);
  await launchAndClose(userDataDir, (dir) => {
    mergeSettings(dir, {
      apiOrigin: "http://127.0.0.1:1",
      cloudConnectionEnabled: true,
    });
  });

  const record = bootStore(userDataDir).getSyncConsentRecord();
  assert.equal(record.tier, "full");
  assert.equal(
    syncTierAllowsSessionMetadata(
      consentTierForOrg(record, SPEC_ORGANIZATION_ID)
    ),
    true,
    "the relaunch that renders the cloud content must still read cloud"
  );
});

test("a recorded answer survives a relaunch the launcher also seeds", async () => {
  const userDataDir = makeUserDataDir();

  await launchAndClose(userDataDir);
  bootStore(userDataDir).setDataSyncLevel(DataSyncLevel.Off);

  await launchAndClose(userDataDir, (dir) => {
    mergeSettings(dir, {
      apiOrigin: "http://127.0.0.1:1",
      cloudConnectionEnabled: true,
    });
  });

  const store = bootStore(userDataDir);
  assert.equal(
    store.getSyncObservabilityTier(),
    "local",
    "the launcher overwrote an answer this profile had already recorded"
  );
  assert.equal(
    store.getDataSyncLevel(),
    DataSyncLevel.Off,
    "the recorded Off no longer reconciles to Off against a cloud profile's live flags"
  );
});

test("a spec's own beforeLaunch answer wins over the launcher's", async () => {
  const userDataDir = makeUserDataDir();

  await launchAndClose(userDataDir, (dir) => {
    mergeSettings(dir, { syncObservabilityTier: null });
  });

  const record = bootStore(userDataDir).getSyncConsentRecord();
  assert.equal(
    record.tier,
    null,
    "an explicit not-consented answer must survive"
  );
  assert.equal(
    syncTierAllowsSessionMetadata(
      consentTierForOrg(record, SPEC_ORGANIZATION_ID)
    ),
    false,
    "a spec that declines consent must hold the reader local"
  );
});

function makeUserDataDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "iss-10554-auth-launch-"));
  tempDirs.push(dir);
  return dir;
}

function mergeSettings(
  userDataDir: string,
  patch: Record<string, unknown>
): void {
  const file = path.join(userDataDir, `${STORE_NAME}.json`);
  const raw = fs.existsSync(file)
    ? JSON.parse(fs.readFileSync(file, "utf8"))
    : {};
  fs.writeFileSync(file, JSON.stringify({ ...raw, ...patch }), "utf8");
}

function bootStore(userDataDir: string): SettingsStore {
  return new SettingsStore({ cwd: userDataDir, name: STORE_NAME });
}

async function launchAndClose(
  userDataDir: string,
  beforeLaunch?: (dir: string) => void
): Promise<void> {
  const { cleanup } = await launchAuthenticatedDesktopApp({
    beforeLaunch,
    launchElectron: succeedingElectronLauncher(spawnedChildren),
    userDataDir,
  });
  await cleanup();
}
