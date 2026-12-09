import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DataSyncLevel } from "@repo/api/src/types/data-sync-level";
import { afterEach, test } from "vitest";
import { registerSettingsIpcHandlers } from "../src/main/ipc/settings-ipc.js";
import {
  ApiKeyStore,
  type SafeStorageLike,
} from "../src/main/settings/api-key-store.js";
import { SettingsStore } from "../src/main/settings/settings-store.js";
import { DESKTOP_TRANSCRIPT_SYNC_FEATURE_FLAG_KEY } from "../src/shared/feature-flags.js";
import { SettingsIpcChannel } from "../src/shared/settings-ipc-channel.js";

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function makeSafeStorage(): SafeStorageLike {
  return {
    isEncryptionAvailable: () => true,
    encryptString: (plainText: string) =>
      Buffer.from(`stub:${plainText}`, "utf-8"),
    decryptString: (encrypted: Buffer) => {
      const s = encrypted.toString("utf-8");
      return s.startsWith("stub:") ? s.slice(5) : s;
    },
  };
}

type IpcHandler = (event: unknown, payload?: unknown) => unknown;

function setup(): {
  update: (payload: Record<string, unknown>) => Promise<unknown>;
  store: SettingsStore;
} {
  const tmpDir = makeTempDir("settings-ipc-consent-");
  const store = new SettingsStore({ cwd: tmpDir, name: "settings" });
  const apiKeyStore = new ApiKeyStore({
    cwd: tmpDir,
    name: "secrets",
    safeStorage: makeSafeStorage(),
  });
  const handlers = new Map<string, IpcHandler>();
  registerSettingsIpcHandlers(
    {
      handle: (channel, listener) => {
        handlers.set(channel, listener as IpcHandler);
      },
    },
    {
      isTrustedSender: () => true,
      settingsStore: store,
      apiKeyStore,
      isGoldenMode: () => false,
      cancelManagedOnboardingForUserChange: () => {},
      getCloudConnectionEnabled: () => store.getCloudConnectionEnabled(),
      setCloudConnectionEnabled: (enabled) =>
        store.setCloudConnectionEnabled(enabled),
      sendFlagsChanged: () => {},
      restartCloudRegistration: () => {},
      restartCollectors: () => {},
    }
  );
  const handler = handlers.get(SettingsIpcChannel.UpdateSettings);
  if (!handler) {
    throw new Error("UpdateSettings handler must be registered");
  }
  return {
    update: (payload) => Promise.resolve(handler({}, payload)),
    store,
  };
}

test("FEA-4103: updateSettings cannot independently enable transcript sync", async () => {
  const { update, store } = setup();
  store.setDataSyncLevel(DataSyncLevel.Metadata);
  assert.equal(store.getDataSyncLevel(), DataSyncLevel.Metadata);
  assert.equal(store.getTranscriptSyncEnabled(), false);

  await update({ [DESKTOP_TRANSCRIPT_SYNC_FEATURE_FLAG_KEY]: true });

  assert.equal(
    store.getTranscriptSyncEnabled(),
    false,
    "the derived transcript-sync flag must NOT be settable through the generic path"
  );
  assert.equal(
    store.getDataSyncLevel(),
    DataSyncLevel.Metadata,
    "the canonical level is unchanged — no divergence between UI and enforced egress"
  );
});

test("FEA-4103: updateSettings cannot independently set the observability tier", async () => {
  const { update, store } = setup();
  assert.equal(store.getSyncObservabilityTier(), null);

  await update({ syncObservabilityTier: "full" });

  assert.equal(
    store.getSyncObservabilityTier(),
    null,
    "the derived observability tier must NOT be settable through the generic path"
  );
  assert.equal(store.getDataSyncLevel(), DataSyncLevel.Full);
});

test("FEA-4103: setDataSyncLevel remains the single writer that flips the derived flags", () => {
  const { store } = setup();
  store.setDataSyncLevel(DataSyncLevel.Full);
  assert.equal(
    store.getTranscriptSyncEnabled(),
    true,
    "the canonical setter derives the transcript lane on for Full"
  );
  assert.equal(store.getSyncObservabilityTier(), "full");
  assert.equal(store.getDataSyncLevel(), DataSyncLevel.Full);
});

test("FEA-4103: the orthogonal connectivity flag stays settable through updateSettings", async () => {
  const { update, store } = setup();
  assert.equal(store.getCloudConnectionEnabled(), true);

  await update({ cloudConnectionEnabled: false });

  assert.equal(
    store.getCloudConnectionEnabled(),
    false,
    "the Relay/Gateway connection control still applies through the generic path"
  );
});

test("FEA-4103: mixed payload strips only the consent sub-flags, keeps the rest", async () => {
  const { update, store } = setup();
  store.setDataSyncLevel(DataSyncLevel.Metadata);
  await update({
    [DESKTOP_TRANSCRIPT_SYNC_FEATURE_FLAG_KEY]: true,
    syncObservabilityTier: "full",
    verboseLogging: true,
  });
  assert.equal(
    store.getTranscriptSyncEnabled(),
    false,
    "transcript-sync stripped"
  );
  assert.equal(
    store.getSyncObservabilityTier(),
    "metadata",
    "observability tier stripped — it still reads the level's derived value, not the injected one"
  );
  assert.equal(
    store.getFlag("verboseLogging"),
    true,
    "unrelated flags in the same payload still apply"
  );
});
