import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, test } from "vitest";
import {
  ProfileConfigIpcChannel,
  registerProfileConfigIpcHandlers,
} from "../src/main/ipc/profile-config-ipc.js";
import {
  ApiKeyStore,
  type SafeStorageLike,
} from "../src/main/settings/api-key-store.js";
import { SettingsStore } from "../src/main/settings/settings-store.js";

const SAFE_SANDBOX = "/workspace/projects";
const OTHER_SAFE_SANDBOX = "/workspace/other-repos";
const GLOBAL_SANDBOX = "/workspace/global";

const RISKY_ROOT_RE = /home directory or a system root/i;
const REQUIRED_RE = /required/i;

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

function makeSettings(tmpDir: string, name = "settings"): SettingsStore {
  return new SettingsStore({ cwd: tmpDir, name });
}

function makeTestSafeStorage(): SafeStorageLike {
  return {
    isEncryptionAvailable: () => true,
    encryptString(plainText: string) {
      return Buffer.from(`stub:${plainText}`, "utf-8");
    },
    decryptString(encrypted: Buffer) {
      const s = encrypted.toString("utf-8");
      return s.startsWith("stub:") ? s.slice(5) : s;
    },
  };
}

function makeApiKeyStore(tmpDir: string): ApiKeyStore {
  return new ApiKeyStore({
    cwd: tmpDir,
    name: "secrets",
    safeStorage: makeTestSafeStorage(),
  });
}

type IpcHandler = (event: unknown, payload?: unknown) => unknown;

function registerHandlers(
  settingsStore: SettingsStore,
  apiKeyStore: ApiKeyStore
): Map<string, IpcHandler> {
  const handlers = new Map<string, IpcHandler>();
  registerProfileConfigIpcHandlers(
    {
      handle: (channel, listener) => {
        handlers.set(channel, listener);
      },
    },
    {
      isTrustedSender: () => true,
      settingsStore,
      apiKeyStore,
      getGatewaySnapshot: () => ({ gatewayPort: null, computeTarget: null }),
      cancelManagedOnboardingForUserChange: () => {},
      onActiveConfigDeleted: () => {},
      onConfigDeleted: () => {},
      restartCloudRegistration: () => {},
      isEncryptionAvailable: () => true,
    }
  );
  return handlers;
}

test("saveConfig persists a valid per-profile sandbox base directory", () => {
  const store = makeSettings(makeTempDir("profile-sandbox-save-"));

  const config = store.saveConfig("Production", {
    sandboxBaseDirectory: SAFE_SANDBOX,
  });

  assert.equal(config.sandboxBaseDirectory, SAFE_SANDBOX);
  assert.equal(store.listConfigs()[0].sandboxBaseDirectory, SAFE_SANDBOX);
});

test("saveConfig omits the sandbox field when none is provided", () => {
  const store = makeSettings(makeTempDir("profile-sandbox-absent-"));

  const config = store.saveConfig("Production");

  assert.equal(config.sandboxBaseDirectory, undefined);
  assert.ok(
    !("sandboxBaseDirectory" in store.listConfigs()[0]),
    "absent sandbox must not be serialized onto the profile"
  );
});

test("saveConfig rejects a risky-root sandbox (FEA-3641) and creates nothing", () => {
  const store = makeSettings(makeTempDir("profile-sandbox-risky-save-"));

  assert.throws(
    () => store.saveConfig("Production", { sandboxBaseDirectory: "/Users/me" }),
    RISKY_ROOT_RE
  );
  assert.deepEqual(store.listConfigs(), []);
});

test("saveConfig rejects an empty-string sandbox", () => {
  const store = makeSettings(makeTempDir("profile-sandbox-empty-save-"));

  assert.throws(
    () => store.saveConfig("Production", { sandboxBaseDirectory: "   " }),
    REQUIRED_RE
  );
});

test("updateConfigConnection persists a valid sandbox and rejects a risky root", () => {
  const store = makeSettings(makeTempDir("profile-sandbox-update-"));
  const config = store.saveConfig("Production");

  const updated = store.updateConfigConnection(config.id, {
    sandboxBaseDirectory: SAFE_SANDBOX,
  });
  assert.equal(updated.sandboxBaseDirectory, SAFE_SANDBOX);

  assert.throws(
    () =>
      store.updateConfigConnection(config.id, {
        sandboxBaseDirectory: "~",
      }),
    RISKY_ROOT_RE
  );
  assert.equal(store.listConfigs()[0].sandboxBaseDirectory, SAFE_SANDBOX);
});

test("applyConfig applies a profile's sandbox to the global scope root", () => {
  const store = makeSettings(makeTempDir("profile-sandbox-apply-"));
  store.setSandboxBaseDirectory(GLOBAL_SANDBOX);
  const config = store.saveConfig("Production", {
    sandboxBaseDirectory: SAFE_SANDBOX,
  });

  store.applyConfig(config.id);

  assert.equal(store.getSandboxBaseDirectory(), SAFE_SANDBOX);
});

test("applyConfig leaves the global sandbox untouched when the profile omits one", () => {
  const store = makeSettings(makeTempDir("profile-sandbox-apply-fallback-"));
  store.setSandboxBaseDirectory(GLOBAL_SANDBOX);
  const config = store.saveConfig("Legacy");

  store.applyConfig(config.id);

  assert.equal(store.getSandboxBaseDirectory(), GLOBAL_SANDBOX);
});

test("ensureActiveConfigForCurrentOrigins does not clobber the global sandbox with a reused profile's sandbox", () => {
  const store = makeSettings(makeTempDir("profile-sandbox-reconcile-"));
  store.setApiOrigin("https://api.test");
  store.setWebAppOrigin("https://app.test");
  store.saveConfig("Existing", { sandboxBaseDirectory: OTHER_SAFE_SANDBOX });
  store.setActiveConfigId(null);
  store.setSandboxBaseDirectory(GLOBAL_SANDBOX);

  store.ensureActiveConfigForCurrentOrigins();

  assert.equal(store.getSandboxBaseDirectory(), GLOBAL_SANDBOX);
});

test("applyConfig IPC applies the profile sandbox as the global scope root", () => {
  const tmpDir = makeTempDir("profile-sandbox-ipc-apply-seed-");
  const store = makeSettings(tmpDir);
  const apiKeyStore = makeApiKeyStore(tmpDir);
  store.setSandboxBaseDirectory(GLOBAL_SANDBOX);
  const config = store.saveConfig("Production", {
    sandboxBaseDirectory: OTHER_SAFE_SANDBOX,
  });
  const handlers = registerHandlers(store, apiKeyStore);
  const applyConfig = handlers.get(ProfileConfigIpcChannel.ApplyConfig);
  assert.ok(applyConfig);

  applyConfig(null, { id: config.id });

  assert.equal(store.getSandboxBaseDirectory(), OTHER_SAFE_SANDBOX);
});

test("saveConfig IPC applies the sandbox when creating+activating a profile", () => {
  const tmpDir = makeTempDir("profile-sandbox-ipc-save-seed-");
  const store = makeSettings(tmpDir);
  const apiKeyStore = makeApiKeyStore(tmpDir);
  store.setSandboxBaseDirectory(GLOBAL_SANDBOX);
  const handlers = registerHandlers(store, apiKeyStore);
  const saveConfig = handlers.get(ProfileConfigIpcChannel.SaveConfig);
  assert.ok(saveConfig);

  saveConfig(null, {
    name: "Production",
    apiOrigin: "https://api.test",
    webAppOrigin: "https://app.test",
    sandboxBaseDirectory: OTHER_SAFE_SANDBOX,
  });

  assert.equal(store.getSandboxBaseDirectory(), OTHER_SAFE_SANDBOX);
});

test("saveConfig IPC rejects a risky-root sandbox before persisting", () => {
  const tmpDir = makeTempDir("profile-sandbox-ipc-risky-");
  const store = makeSettings(tmpDir);
  const apiKeyStore = makeApiKeyStore(tmpDir);
  const handlers = registerHandlers(store, apiKeyStore);
  const saveConfig = handlers.get(ProfileConfigIpcChannel.SaveConfig);
  assert.ok(saveConfig);

  assert.throws(
    () =>
      saveConfig(null, {
        name: "Production",
        apiOrigin: "https://api.test",
        webAppOrigin: "https://app.test",
        sandboxBaseDirectory: "/Users/me",
      }),
    RISKY_ROOT_RE
  );
  assert.deepEqual(store.listConfigs(), []);
});
test("saveConfig IPC drops a non-string sandbox instead of coercing it", () => {
  const tmpDir = makeTempDir("profile-sandbox-ipc-nonstring-");
  const store = makeSettings(tmpDir);
  const apiKeyStore = makeApiKeyStore(tmpDir);
  const handlers = registerHandlers(store, apiKeyStore);
  const saveConfig = handlers.get(ProfileConfigIpcChannel.SaveConfig);
  assert.ok(saveConfig);

  saveConfig(null, {
    name: "Production",
    apiOrigin: "https://api.test",
    webAppOrigin: "https://app.test",
    sandboxBaseDirectory: 42,
  });

  const persisted = store.listConfigs()[0];
  assert.equal("sandboxBaseDirectory" in persisted, false);
});
