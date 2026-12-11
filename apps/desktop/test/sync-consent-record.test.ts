import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, test } from "vitest";
import { SettingsStore } from "../src/main/settings/settings-store.js";
import { hasRecordedSyncConsent } from "../src/shared/sync-consent.js";

const ORG = "org_current";
const OTHER_ORG = "org_previous";
const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function makeStore(seed: Record<string, unknown> = {}): SettingsStore {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "sync-consent-"));
  tempDirs.push(tmpDir);
  const storeName = "test-settings";
  if (Object.keys(seed).length > 0) {
    fs.writeFileSync(
      path.join(tmpDir, `${storeName}.json`),
      JSON.stringify(seed)
    );
  }
  return new SettingsStore({ cwd: tmpDir, name: storeName });
}

test("a fresh install reports no recorded consent, even though it reports a level", () => {
  const store = makeStore();
  assert.notEqual(
    store.getDataSyncLevel(),
    null,
    "getDataSyncLevel reconciles an unset value into a real level"
  );
  assert.equal(
    store.getSyncObservabilityTier(),
    null,
    "the tier stays null until someone actually answers"
  );
});

test("getSyncConsentOrganizationId defaults to null", () => {
  assert.equal(makeStore().getSyncConsentOrganizationId(), null);
});

test("a fresh install reports NO org binding, distinct from a null one", () => {
  const store = makeStore();
  assert.equal(store.hasSyncConsentOrganizationBinding(), false);
});

test("writing a null org still counts as BOUND", () => {
  const store = makeStore();
  store.setSyncConsentOrganizationId(null);
  assert.equal(store.getSyncConsentOrganizationId(), null);
  assert.equal(
    store.hasSyncConsentOrganizationBinding(),
    true,
    "a deliberate null must not read as a legacy record"
  );
});

test("setSyncConsentOrganizationId round-trips, including back to null", () => {
  const store = makeStore();
  store.setSyncConsentOrganizationId(ORG);
  assert.equal(store.getSyncConsentOrganizationId(), ORG);
  store.setSyncConsentOrganizationId(null);
  assert.equal(store.getSyncConsentOrganizationId(), null);
});

test("setDataSyncLevel records a tier, which is what marks the question answered", () => {
  const store = makeStore();
  store.setDataSyncLevel("metadata");
  assert.equal(store.getSyncObservabilityTier(), "metadata");
});

test("choosing Off still counts as an answer", () => {
  const store = makeStore();
  store.setDataSyncLevel("off");
  assert.equal(store.getSyncObservabilityTier(), "local");
  assert.equal(
    hasRecordedSyncConsent(
      {
        tier: store.getSyncObservabilityTier(),
        organizationId: store.getSyncConsentOrganizationId(),
        bound: store.hasSyncConsentOrganizationBinding(),
      },
      ORG
    ),
    true
  );
});

test("hasRecordedSyncConsent is false when the tier was never set", () => {
  assert.equal(
    hasRecordedSyncConsent(
      { tier: null, organizationId: null, bound: false },
      ORG
    ),
    false
  );
});

test("hasRecordedSyncConsent is true for an answer bound to the same org", () => {
  assert.equal(
    hasRecordedSyncConsent(
      { tier: "full", organizationId: ORG, bound: true },
      ORG
    ),
    true
  );
});

test("hasRecordedSyncConsent is false for an answer bound to a different org", () => {
  assert.equal(
    hasRecordedSyncConsent(
      { tier: "full", organizationId: OTHER_ORG, bound: true },
      ORG
    ),
    false
  );
});

test("hasRecordedSyncConsent honors a pre-ISS-5489 answer with no org bound", () => {
  assert.equal(
    hasRecordedSyncConsent(
      { tier: "full", organizationId: null, bound: false },
      ORG
    ),
    true,
    "an install that consented before the binding existed must not be re-asked"
  );
});

test("a full write cycle leaves the device answered for that org", () => {
  const store = makeStore();
  store.setDataSyncLevel("full");
  store.setSyncConsentOrganizationId(ORG);
  const record = {
    tier: store.getSyncObservabilityTier(),
    organizationId: store.getSyncConsentOrganizationId(),
    bound: store.hasSyncConsentOrganizationBinding(),
  };
  assert.equal(hasRecordedSyncConsent(record, ORG), true);
  assert.equal(
    hasRecordedSyncConsent(record, OTHER_ORG),
    false,
    "switching orgs re-asks"
  );
});

test("a consent recorded with no org does NOT honor itself for a real org", () => {
  const store = makeStore();
  store.setSyncConsentOrganizationId(null);
  store.setDataSyncLevel("full");
  const record = {
    tier: store.getSyncObservabilityTier(),
    organizationId: store.getSyncConsentOrganizationId(),
    bound: store.hasSyncConsentOrganizationBinding(),
  };
  assert.equal(hasRecordedSyncConsent(record, null), true, "same identity");
  assert.equal(
    hasRecordedSyncConsent(record, ORG),
    false,
    "joining an org must re-ask"
  );
});
