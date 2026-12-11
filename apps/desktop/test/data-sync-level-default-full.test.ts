import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, test } from "vitest";
import type { SettingsMigrationTarget } from "../src/main/settings/settings-migrations.js";
import { runSettingsMigrations } from "../src/main/settings/settings-migrations.js";
import { SettingsStore } from "../src/main/settings/settings-store.js";
import { DEFAULT_DESKTOP_SETTINGS } from "../src/shared/contracts.js";

const SIMULATED_CRASH = /simulated crash/;

const STORE_NAME = "desktop-settings";

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function makeStoreDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "iss10554-"));
  tempDirs.push(dir);
  return dir;
}

function seedStoreFile(dir: string, contents: Record<string, unknown>): void {
  fs.writeFileSync(
    path.join(dir, `${STORE_NAME}.json`),
    JSON.stringify(contents)
  );
}

function readStoreFile(dir: string): Record<string, unknown> {
  return JSON.parse(
    fs.readFileSync(path.join(dir, `${STORE_NAME}.json`), "utf8")
  ) as Record<string, unknown>;
}

test("ISS-10554: a first launch (nothing ever persisted) settles on full", () => {
  const dir = makeStoreDir();

  const store = new SettingsStore({ cwd: dir, name: STORE_NAME });

  assert.equal(store.getDataSyncLevel(), "full");
  assert.equal(store.getAll().dataSyncLevel, "full");
});

test("ISS-10554: the first-launch seed grants NO consent", () => {
  const dir = makeStoreDir();

  const store = new SettingsStore({ cwd: dir, name: STORE_NAME });

  assert.equal(
    store.getSyncObservabilityTier(),
    null,
    "the consent VALUE is what every gate reads, and it must be not-consented"
  );
  assert.equal(store.hasSyncObservabilityTierBeenSet(), true);
  assert.equal(readStoreFile(dir).syncObservabilityTier, null);
});

test("ISS-10554: a second boot of a seeded install does not grandfather a consent tier", () => {
  const dir = makeStoreDir();

  new SettingsStore({ cwd: dir, name: STORE_NAME });
  const secondBoot = new SettingsStore({ cwd: dir, name: STORE_NAME });

  assert.equal(
    secondBoot.getSyncObservabilityTier(),
    null,
    "the seeded transcript flag must not be read back as evidence the user consented to full sync"
  );
  assert.equal(secondBoot.getDataSyncLevel(), "full");
});

const EXISTING_INSTALLS = [
  {
    level: "off",
    persisted: {
      dataSyncLevel: "off",
      cloudConnectionEnabled: false,
      transcriptSyncEnabled: false,
      syncObservabilityTier: "local",
    },
  },
  {
    level: "metadata",
    persisted: {
      dataSyncLevel: "metadata",
      cloudConnectionEnabled: true,
      transcriptSyncEnabled: false,
      syncObservabilityTier: "metadata",
    },
  },
  {
    level: "redacted",
    persisted: {
      dataSyncLevel: "redacted",
      cloudConnectionEnabled: true,
      transcriptSyncEnabled: false,
      syncObservabilityTier: "metadata",
    },
  },
  {
    level: "full",
    persisted: {
      dataSyncLevel: "full",
      cloudConnectionEnabled: true,
      transcriptSyncEnabled: true,
      syncObservabilityTier: "full",
    },
  },
] as const;

for (const install of EXISTING_INSTALLS) {
  test(`ISS-10554: an existing install on ${install.level} is left on ${install.level}`, () => {
    const dir = makeStoreDir();
    seedStoreFile(dir, install.persisted);

    const store = new SettingsStore({ cwd: dir, name: STORE_NAME });

    assert.equal(store.getDataSyncLevel(), install.level);
    assert.equal(store.getAll().dataSyncLevel, install.level);
    assert.equal(
      readStoreFile(dir).dataSyncLevel,
      install.level,
      "the persisted choice itself must survive the boot migration"
    );
  });
}

test("ISS-10554: an existing install that never chose is not widened to full", () => {
  const dir = makeStoreDir();
  seedStoreFile(dir, {
    dataSyncLevel: null,
    savedConfigs: [],
    activeConfigId: null,
  });

  const store = new SettingsStore({ cwd: dir, name: STORE_NAME });

  assert.equal(store.getDataSyncLevel(), "metadata");
  assert.equal(store.getAll().dataSyncLevel, "metadata");
  assert.equal(store.hasSyncObservabilityTierBeenSet(), true);
  assert.equal(store.getSyncObservabilityTier(), null);
});

test("ISS-10554: an existing legacy install reconciles from its flags, not from the new default", () => {
  const dir = makeStoreDir();
  seedStoreFile(dir, {
    cloudConnectionEnabled: true,
    transcriptSyncEnabled: false,
  });

  const store = new SettingsStore({ cwd: dir, name: STORE_NAME });

  assert.equal(store.getDataSyncLevel(), "metadata");
  assert.equal(
    store.getSyncObservabilityTier(),
    null,
    "legacy flags preserve the effective level but never imply an explicit choice"
  );
});

test("ISS-10554: an out-of-domain persisted level falls back to the flag derivation, not to full", () => {
  const dir = makeStoreDir();
  seedStoreFile(dir, {
    dataSyncLevel: "ultra",
    cloudConnectionEnabled: true,
    transcriptSyncEnabled: false,
    syncObservabilityTier: "metadata",
  });

  const store = new SettingsStore({ cwd: dir, name: STORE_NAME });

  assert.equal(store.getDataSyncLevel(), "metadata");
});

test("ISS-10554: the declared DesktopSettings default states full sync", () => {
  assert.equal(DEFAULT_DESKTOP_SETTINGS.dataSyncLevel, "full");
});

function makeRecordingTarget(options?: {
  readonly crashOnWrite?: (values: Record<string, unknown>) => boolean;
}): {
  target: SettingsMigrationTarget;
  writes: Record<string, unknown>[];
  backing: Record<string, unknown>;
} {
  const backing: Record<string, unknown> = {};
  const writes: Record<string, unknown>[] = [];
  const record = (values: Record<string, unknown>) => {
    writes.push(values);
    Object.assign(backing, values);
    if (options?.crashOnWrite?.(values)) {
      throw new Error("simulated crash mid-migration");
    }
  };
  const rawStore = {
    get store() {
      return { ...backing };
    },
    get(key: string, defaultValue?: unknown) {
      return key in backing ? backing[key] : defaultValue;
    },
    set(keyOrValues: string | Record<string, unknown>, value?: unknown) {
      if (typeof keyOrValues === "string") {
        record({ [keyOrValues]: value });
        return;
      }
      record(keyOrValues);
    },
    delete(key: string) {
      Reflect.deleteProperty(backing, key);
    },
  };
  const target = {
    rawStore,
    getFlag: (key: string) =>
      (key in backing
        ? backing[key]
        : DEFAULT_DESKTOP_SETTINGS[
            key as keyof typeof DEFAULT_DESKTOP_SETTINGS
          ]) === true,
    setFlag: (key: string, flagValue: boolean) => record({ [key]: flagValue }),
    getSyncObservabilityTier: () => null,
    getSavedConfigs: () => [],
    setSavedConfigs: () => {},
  } as unknown as SettingsMigrationTarget;
  return { target, writes, backing };
}

test("ISS-10554: the first-launch seed is one atomic store write", () => {
  const { target, writes } = makeRecordingTarget();

  runSettingsMigrations(target);

  const levelWrites = writes.filter((w) => "dataSyncLevel" in w);
  assert.equal(levelWrites.length, 1, "the level must be written exactly once");
  const seedWrite = levelWrites[0];
  assert.equal(seedWrite.dataSyncLevel, "full");
  assert.equal(
    "syncObservabilityTier" in seedWrite &&
      seedWrite.syncObservabilityTier === null,
    true,
    "the explicit not-consented tier must ride the SAME write as the level — a torn seed grandfathers a consent tier nobody agreed to"
  );
  assert.equal(
    seedWrite.transcriptSyncEnabled,
    true,
    "the derived transcript flag must ride the same write as the level it derives from"
  );
  assert.equal(
    writes.some((w) => w.syncObservabilityTier != null),
    false,
    "the seed must never write a non-null consent tier"
  );
});

const isSeedWrite = (values: Record<string, unknown>): boolean =>
  "dataSyncLevel" in values;

test("ISS-10554: a first launch interrupted by a crash has already persisted the seed", () => {
  const { target, backing } = makeRecordingTarget({
    crashOnWrite: (values) => !isSeedWrite(values),
  });

  assert.throws(() => runSettingsMigrations(target), SIMULATED_CRASH);

  assert.equal(
    backing.dataSyncLevel,
    "full",
    "the seed must land before any other migration can persist a key"
  );
  assert.equal(
    backing.agentCollaborationNetworkResidueCleared,
    true,
    "and the crash must really have been taken after an unrelated key was persisted, or this case proves nothing"
  );
  assert.equal(backing.syncObservabilityTier, null);
  assert.equal("syncObservabilityTier" in backing, true);
});

test("ISS-10554: restarting after an interrupted first launch still settles on full", () => {
  const { target, backing } = makeRecordingTarget({
    crashOnWrite: (values) => !isSeedWrite(values),
  });
  assert.throws(() => runSettingsMigrations(target), SIMULATED_CRASH);

  const dir = makeStoreDir();
  assert.equal(
    Object.keys(backing).length > 0,
    true,
    "the survivor must be non-empty — an empty one would boot as a fresh first launch and prove nothing"
  );
  seedStoreFile(dir, backing);

  const restarted = new SettingsStore({ cwd: dir, name: STORE_NAME });

  assert.equal(
    restarted.getDataSyncLevel(),
    "full",
    "a crash during the first launch must not downgrade the install to the metadata floor"
  );
  assert.equal(restarted.getAll().dataSyncLevel, "full");
  assert.equal(
    restarted.getSyncObservabilityTier(),
    null,
    "and the restart must still not manufacture consent"
  );
});
