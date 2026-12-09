import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ELIGIBLE_BRANCH_NAVIGATION_FLAG_KEY } from "@repo/api/src/types/eligible-branch-navigation-flag";
import { afterEach, test } from "vitest";
import { SettingsStore } from "../src/main/settings/settings-store.js";

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("constructor deletes the retired Sessions-list Labs keys from persisted store (ISS-5366)", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "settings-migration-"));
  tempDirs.push(tmpDir);

  const retiredKeys = [
    "sessions-transcript-sync-status",
    "sessions-status-pill-sync-state",
    "sessions-honest-unknown-states",
    "sessions-owner-name-resolution",
    "sessions-row-state-chip-parity",
  ];
  const storeName = "test-settings-sessions-list-retired";
  fs.writeFileSync(
    path.join(tmpDir, `${storeName}.json`),
    JSON.stringify({
      ...Object.fromEntries(retiredKeys.map((key, i) => [key, i % 2 === 0])),
      sandboxBaseDirectory: "/Users/test/Source",
    })
  );

  const store = new SettingsStore({ cwd: tmpDir, name: storeName });
  const all = store.getAll();

  for (const retiredKey of retiredKeys) {
    assert.equal(
      retiredKey in all,
      false,
      `${retiredKey} should be removed from getAll()`
    );
  }
  assert.equal(
    all.sandboxBaseDirectory,
    "/Users/test/Source",
    "other settings should be preserved"
  );
});

test("constructor deletes the retired summary-strip Labs keys from persisted store (ISS-5366)", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "settings-migration-"));
  tempDirs.push(tmpDir);

  const storeName = "test-settings-summary-strip-retired";
  fs.writeFileSync(
    path.join(tmpDir, `${storeName}.json`),
    JSON.stringify({
      "summary-strip-density": false,
      "summary-strip-density-tier": true,
      "summary-strip-column-cardinality": false,
      sandboxBaseDirectory: "/Users/test/Source",
    })
  );

  const store = new SettingsStore({ cwd: tmpDir, name: storeName });
  const all = store.getAll();

  for (const retiredKey of [
    "summary-strip-density",
    "summary-strip-density-tier",
    "summary-strip-column-cardinality",
  ]) {
    assert.equal(
      retiredKey in all,
      false,
      `${retiredKey} should be removed from getAll()`
    );
  }
  assert.equal(
    all.sandboxBaseDirectory,
    "/Users/test/Source",
    "other settings should be preserved"
  );
});

test("constructor deletes the three retired Agents/components Labs keys from the persisted store (ISS-5366)", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "settings-migration-"));
  tempDirs.push(tmpDir);

  const retiredKeys = [
    "component-versions-truncated",
    "agents-loc-per-dollar-display",
    "agents-count-column-alignment",
  ];
  const storeName = "test-settings-iss-5366-agents";
  fs.writeFileSync(
    path.join(tmpDir, `${storeName}.json`),
    JSON.stringify({
      "agents-count-column-alignment": false,
      "agents-loc-per-dollar-display": false,
      "component-versions-truncated": true,
      sandboxBaseDirectory: "/Users/test/Source",
    })
  );

  const store = new SettingsStore({ cwd: tmpDir, name: storeName });
  const all = store.getAll();

  for (const key of retiredKeys) {
    assert.equal(key in all, false, `${key} should be removed from getAll()`);
  }
  assert.equal(
    all.sandboxBaseDirectory,
    "/Users/test/Source",
    "other settings should be preserved"
  );
});

test("constructor deletes the retired cloud-read-cutover-gate Labs key from the persisted store (ISS-5477)", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "settings-migration-"));
  tempDirs.push(tmpDir);

  const storeName = "test-settings-iss-5477-cutover";
  fs.writeFileSync(
    path.join(tmpDir, `${storeName}.json`),
    JSON.stringify({
      "cloud-read-cutover-gate": false,
      sandboxBaseDirectory: "/Users/test/Source",
    })
  );

  const store = new SettingsStore({ cwd: tmpDir, name: storeName });
  const all = store.getAll();

  assert.equal(
    "cloud-read-cutover-gate" in all,
    false,
    "cloud-read-cutover-gate should be removed from getAll()"
  );
  assert.equal(
    all.sandboxBaseDirectory,
    "/Users/test/Source",
    "other settings should be preserved"
  );
});

test("constructor deletes the retired sessions-row-qualifiers-column Labs key from the persisted store (ISS-5666)", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "settings-migration-"));
  tempDirs.push(tmpDir);

  const storeName = "test-settings-iss-5666-qualifiers";
  fs.writeFileSync(
    path.join(tmpDir, `${storeName}.json`),
    JSON.stringify({
      "sessions-row-qualifiers-column": false,
      sandboxBaseDirectory: "/Users/test/Source",
    })
  );

  const store = new SettingsStore({ cwd: tmpDir, name: storeName });
  const all = store.getAll();

  assert.equal(
    "sessions-row-qualifiers-column" in all,
    false,
    "sessions-row-qualifiers-column should be removed from getAll()"
  );
  assert.equal(
    all.sandboxBaseDirectory,
    "/Users/test/Source",
    "other settings should be preserved"
  );
});

test("constructor deletes the retired grid-table-width-budget Labs key from the persisted store (ISS-6245)", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "settings-migration-"));
  tempDirs.push(tmpDir);

  const storeName = "test-settings-iss-6245-width-budget";
  fs.writeFileSync(
    path.join(tmpDir, `${storeName}.json`),
    JSON.stringify({
      "grid-table-width-budget": true,
      sandboxBaseDirectory: "/Users/test/Source",
    })
  );

  const store = new SettingsStore({ cwd: tmpDir, name: storeName });
  const all = store.getAll();

  assert.equal(
    "grid-table-width-budget" in all,
    false,
    "grid-table-width-budget should be removed from getAll()"
  );
  assert.equal(
    all.sandboxBaseDirectory,
    "/Users/test/Source",
    "other settings should be preserved"
  );
});

test("constructor deletes the retired session-timeline-jump-feedback Labs key from the persisted store (ISS-6006)", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "settings-migration-"));
  tempDirs.push(tmpDir);

  const storeName = "test-settings-iss-6006-jump-feedback";
  fs.writeFileSync(
    path.join(tmpDir, `${storeName}.json`),
    JSON.stringify({
      "session-timeline-jump-feedback": false,
      sandboxBaseDirectory: "/Users/test/Source",
    })
  );

  const store = new SettingsStore({ cwd: tmpDir, name: storeName });
  const all = store.getAll();

  assert.equal(
    "session-timeline-jump-feedback" in all,
    false,
    "session-timeline-jump-feedback should be removed from getAll()"
  );
  assert.equal(
    all.sandboxBaseDirectory,
    "/Users/test/Source",
    "other settings should be preserved"
  );
});

test("constructor deletes the retired sessions-detail-prototype-parity Labs key from the persisted store (ISS-5999)", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "settings-migration-"));
  tempDirs.push(tmpDir);

  const storeName = "test-settings-iss-5999-detail-parity";
  fs.writeFileSync(
    path.join(tmpDir, `${storeName}.json`),
    JSON.stringify({
      "sessions-detail-prototype-parity": false,
      sandboxBaseDirectory: "/Users/test/Source",
    })
  );

  const store = new SettingsStore({ cwd: tmpDir, name: storeName });
  const all = store.getAll();

  assert.equal(
    "sessions-detail-prototype-parity" in all,
    false,
    "sessions-detail-prototype-parity should be removed from getAll()"
  );
  assert.equal(
    all.sandboxBaseDirectory,
    "/Users/test/Source",
    "other settings should be preserved"
  );
});

test("constructor deletes the retired collapsible-import-splash Labs key from the persisted store (ISS-6118)", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "settings-migration-"));
  tempDirs.push(tmpDir);

  const storeName = "test-settings-iss-6118-collapsible-splash";
  fs.writeFileSync(
    path.join(tmpDir, `${storeName}.json`),
    JSON.stringify({
      "collapsible-import-splash": false,
      sandboxBaseDirectory: "/Users/test/Source",
    })
  );

  const store = new SettingsStore({ cwd: tmpDir, name: storeName });
  const all = store.getAll();

  assert.equal(
    "collapsible-import-splash" in all,
    false,
    "collapsible-import-splash should be removed from getAll()"
  );
  assert.equal(
    all.sandboxBaseDirectory,
    "/Users/test/Source",
    "other settings should be preserved"
  );
});

test("constructor deletes the retired Branches server-pagination Labs key from the persisted store (ISS-7870)", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "settings-migration-"));
  tempDirs.push(tmpDir);

  const storeName = "test-settings-iss-7870-branches-server-page";
  fs.writeFileSync(
    path.join(tmpDir, `${storeName}.json`),
    JSON.stringify({
      "branches-server-pagination": false,
      sandboxBaseDirectory: "/tmp/symphony-source",
    })
  );

  const store = new SettingsStore({ cwd: tmpDir, name: storeName });
  const all = store.getAll();

  assert.equal(
    "branches-server-pagination" in all,
    false,
    "branches-server-pagination should be removed from getAll()"
  );
  assert.equal(
    all.sandboxBaseDirectory,
    "/tmp/symphony-source",
    "other settings should be preserved"
  );
});

test("constructor deletes the retired sessions-merged-loc-rung Labs key from the persisted store (ISS-9964)", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "settings-migration-"));
  tempDirs.push(tmpDir);

  const storeName = "test-settings-iss-9964-merged-loc-rung";
  fs.writeFileSync(
    path.join(tmpDir, `${storeName}.json`),
    JSON.stringify({
      "sessions-merged-loc-rung": false,
      sandboxBaseDirectory: "/tmp/symphony-source",
    })
  );

  const store = new SettingsStore({ cwd: tmpDir, name: storeName });
  const all = store.getAll();

  assert.equal(
    "sessions-merged-loc-rung" in all,
    false,
    "sessions-merged-loc-rung should be removed from getAll()"
  );
  assert.equal(
    all.sandboxBaseDirectory,
    "/tmp/symphony-source",
    "other settings should be preserved"
  );
});

test("constructor deletes the retired eligible-branch-navigation Desktop setting from the persisted store (ISS-14561)", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "settings-migration-"));
  tempDirs.push(tmpDir);

  const storeName = "test-settings-iss-14561-eligible-branch-navigation";
  fs.writeFileSync(
    path.join(tmpDir, `${storeName}.json`),
    JSON.stringify({
      [ELIGIBLE_BRANCH_NAVIGATION_FLAG_KEY]: true,
      sandboxBaseDirectory: "/tmp/symphony-source",
    })
  );

  const store = new SettingsStore({ cwd: tmpDir, name: storeName });
  const all = store.getAll();

  assert.equal(
    ELIGIBLE_BRANCH_NAVIGATION_FLAG_KEY in all,
    false,
    `${ELIGIBLE_BRANCH_NAVIGATION_FLAG_KEY} should be removed from getAll()`
  );
  assert.equal(
    all.sandboxBaseDirectory,
    "/tmp/symphony-source",
    "other settings should be preserved"
  );
});
