import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test, vi } from "vitest";
import { registerSettingsIpcHandlers } from "../src/main/ipc/settings-ipc.js";
import {
  ApiKeyStore,
  type SafeStorageLike,
} from "../src/main/settings/api-key-store.js";
import { SettingsStore } from "../src/main/settings/settings-store.js";
import { BinaryPathsIpcChannel } from "../src/shared/binary-paths-ipc-channel.js";
import type { DesktopSettings } from "../src/shared/contracts.js";
import { SettingsIpcChannel } from "../src/shared/settings-ipc-channel.js";
import {
  createIpcRegistrar,
  isTrustedSenderDouble,
  TRUSTED_EVENT,
  UNTRUSTED_EVENT,
  UNTRUSTED_SENDER_ERROR,
} from "./helpers/ipc-registrar.js";
import { createTempDirManager } from "./helpers/temp-dir.js";

const BINARY_PATHS_ERROR = new RegExp(
  `binaryPaths must be updated via ${BinaryPathsIpcChannel.PatchBinaryPaths}`
);
const ONBOARDING_SANDBOX_ERROR =
  /Complete onboarding requires a sandbox base directory/;
const INVALID_ORIGIN_ERROR = /Origin must use https/;
const MANUAL_CHANGE_REASON = "settings were updated manually";

const { makeSandboxRootTempDir, makeTempDir } = createTempDirManager(
  "settings-ipc-coverage-"
);

type Harness = {
  update: (
    payload: Record<string, unknown>,
    event?: unknown
  ) => Promise<unknown>;
  store: SettingsStore;
  calls: {
    cancelReasons: string[];
    setCloudConnectionEnabled: boolean[];
    flagsChanged: number;
    socketRestarts: number;
  };
};

function makeSafeStorage(): SafeStorageLike {
  return {
    isEncryptionAvailable: () => true,
    encryptString: (plainText: string) =>
      Buffer.from(`stub:${plainText}`, "utf-8"),
    decryptString: (encrypted: Buffer) =>
      encrypted.toString("utf-8").replace("stub:", ""),
  };
}

function setup(options: { goldenMode?: boolean } = {}): Harness {
  const dir = makeTempDir();
  const store = new SettingsStore({ cwd: dir, name: "settings" });
  const apiKeyStore = new ApiKeyStore({
    cwd: dir,
    name: "secrets",
    safeStorage: makeSafeStorage(),
  });
  const calls: Harness["calls"] = {
    cancelReasons: [],
    setCloudConnectionEnabled: [],
    flagsChanged: 0,
    socketRestarts: 0,
  };
  const runtime = { connectionEnabled: true };
  const ipc = createIpcRegistrar();
  registerSettingsIpcHandlers(ipc.registrar, {
    isTrustedSender: isTrustedSenderDouble,
    settingsStore: store,
    apiKeyStore,
    isGoldenMode: () => options.goldenMode === true,
    cancelManagedOnboardingForUserChange: (reason) => {
      calls.cancelReasons.push(reason);
    },
    getCloudConnectionEnabled: () => runtime.connectionEnabled,
    setCloudConnectionEnabled: (enabled) => {
      runtime.connectionEnabled = enabled;
      calls.setCloudConnectionEnabled.push(enabled);
    },
    sendFlagsChanged: () => {
      calls.flagsChanged += 1;
    },
    restartCloudRegistration: () => {
      calls.socketRestarts += 1;
    },
    restartCollectors: () => {},
  });
  return {
    update: (payload, event = TRUSTED_EVENT) =>
      new Promise((resolve) => {
        resolve(ipc.invoke(SettingsIpcChannel.UpdateSettings, event, payload));
      }),
    store,
    calls,
  };
}

describe("desktop:update-settings rejections", () => {
  test("an untrusted sender is refused before anything is persisted", async () => {
    const { update, store, calls } = setup();

    await assert.rejects(
      update({ onboardingPopupDismissedPermanent: true }, UNTRUSTED_EVENT),
      UNTRUSTED_SENDER_ERROR
    );
    assert.equal(store.getAll().onboardingPopupDismissedPermanent, false);
    assert.equal(calls.flagsChanged, 0);
  });

  test("a payload carrying binaryPaths is refused with no side effects", async () => {
    const { update, calls } = setup();

    await assert.rejects(
      update({ binaryPaths: { claude: "/usr/bin/claude" } }),
      BINARY_PATHS_ERROR
    );
    assert.equal(calls.flagsChanged, 0);
    assert.deepEqual(calls.cancelReasons, []);
  });

  test("completing onboarding with no sandbox is refused and nothing is persisted", async () => {
    const { update, store, calls } = setup();

    await assert.rejects(
      update({ onboardingCompleted: true }),
      ONBOARDING_SANDBOX_ERROR
    );
    assert.equal(store.getOnboardingCompleted(), false);
    assert.deepEqual(calls.cancelReasons, []);
  });

  test("an invalid origin is refused before the cancel hook runs", async () => {
    const { update, store, calls } = setup();
    const before = store.getApiOrigin();

    await assert.rejects(
      update({ apiOrigin: "http://example.com" }),
      INVALID_ORIGIN_ERROR
    );
    assert.equal(store.getApiOrigin(), before);
    assert.deepEqual(calls.cancelReasons, []);
  });
});

describe("desktop:update-settings normalization", () => {
  test("origins are normalized to their URL origin and the manual-change hook fires", async () => {
    const { update, store, calls } = setup();

    await update({
      apiOrigin: " https://api.example.com/v1 ",
      webAppOrigin: "https://app.example.com/",
    });

    assert.equal(store.getApiOrigin(), "https://api.example.com");
    assert.equal(store.getWebAppOrigin(), "https://app.example.com");
    assert.deepEqual(calls.cancelReasons, [MANUAL_CHANGE_REASON]);
  });

  test("a non-onboarding update does not fire the manual-change hook", async () => {
    const { update, calls } = setup();

    await update({ onboardingPopupDismissedPermanent: true });

    assert.deepEqual(calls.cancelReasons, []);
    assert.equal(calls.flagsChanged, 1);
    assert.equal(calls.socketRestarts, 1);
  });

  test("an update that does not send a sandbox leaves the stored sandbox string untouched", async () => {
    const { update, store } = setup();
    const sandbox = fs.realpathSync(makeTempDir("settings-ipc-sandbox-"));
    const storedWithSlash = `${sandbox}${path.sep}`;
    store.update({ sandboxBaseDirectory: storedWithSlash });

    await update({ onboardingPopupDismissedPermanent: true });

    assert.equal(store.getSandboxBaseDirectory(), storedWithSlash);
  });

  test("planExtractionEnabled reaches the store partial", async () => {
    const { update, store } = setup();
    const spy = vi.spyOn(store, "update");

    await update({ planExtractionEnabled: true });

    assert.equal(spy.mock.calls.length, 1);
    const partial = spy.mock.calls[0]?.[0];
    assert.equal(partial?.planExtractionEnabled, true);
  });

  test("golden mode strips cloudConnectionEnabled so neither store nor socket toggles", async () => {
    const { update, store, calls } = setup({ goldenMode: true });

    await update({ cloudConnectionEnabled: false });

    assert.equal(store.getCloudConnectionEnabled(), true);
    assert.deepEqual(calls.setCloudConnectionEnabled, []);
  });
});

describe("desktop:update-settings side effects", () => {
  test("a changed cloudConnectionEnabled reaches its setter", async () => {
    const { update, store, calls } = setup();

    await update({ cloudConnectionEnabled: false });

    assert.deepEqual(calls.setCloudConnectionEnabled, [false]);
    assert.equal(store.getCloudConnectionEnabled(), false);
  });

  test("re-writing the current cloud value calls no setter", async () => {
    const { update, calls } = setup();

    await update({ cloudConnectionEnabled: true });

    assert.deepEqual(calls.setCloudConnectionEnabled, []);
  });

  test("a new sandbox is canonicalized and persisted", async () => {
    const { update, store, calls } = setup();
    const sandbox = makeSandboxRootTempDir("settings-ipc-sandbox-");

    await update({ sandboxBaseDirectory: `${sandbox}${path.sep}` });

    assert.equal(store.getSandboxBaseDirectory(), sandbox);
    assert.deepEqual(calls.cancelReasons, [MANUAL_CHANGE_REASON]);
  });

  test("completing onboarding with a stored sandbox succeeds", async () => {
    const { update, store } = setup();
    const sandbox = fs.realpathSync(makeTempDir("settings-ipc-sandbox-"));
    store.update({ sandboxBaseDirectory: sandbox });

    const updated = (await update({
      onboardingCompleted: true,
    })) as DesktopSettings;

    assert.equal(updated.onboardingCompleted, true);
  });

  test("onboardingCompleted false needs no sandbox", async () => {
    const { update, store, calls } = setup();

    await update({ onboardingCompleted: false });

    assert.equal(store.getOnboardingCompleted(), false);
    assert.deepEqual(calls.cancelReasons, [MANUAL_CHANGE_REASON]);
  });
});
