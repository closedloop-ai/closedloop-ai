import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, test, vi } from "vitest";

const electronAccess = vi.hoisted(() => ({
  getPathCalls: [] as string[],
  loadCalls: 0,
  userData: "",
}));

vi.mock("../src/main/util/electron-main-module.js", () => {
  const app = {
    isPackaged: false,
    getPath: (name: string) => {
      electronAccess.getPathCalls.push(name);
      return electronAccess.userData;
    },
  };
  return {
    loadElectronMainModule: () => {
      electronAccess.loadCalls += 1;
      return { app };
    },
    getElectronApp: () => app,
  };
});

vi.mock("../src/main/agent-monitor/claude-live-hook-flag.js", () => ({
  isClaudeLiveHookEnabled: () => true,
}));

const openedStorePaths = vi.hoisted(() => [] as string[]);

vi.mock("../src/main/util/persistent-store.js", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("../src/main/util/persistent-store.js")
    >();
  return {
    ...actual,
    createPersistentStore: (
      options: Parameters<typeof actual.createPersistentStore>[0]
    ) => {
      const store = actual.createPersistentStore(options);
      openedStorePaths.push(store.path);
      return store;
    },
  };
});

import {
  type DaemonPathsInput,
  desktopUserDataDirs,
} from "@repo/api/src/types/session-mesh-local";
import { resolveDaemonHome } from "../src/daemon/daemon-paths.js";
import { createDaemonStores } from "../src/daemon/daemon-stores.js";
import {
  DAEMON_STORE_KEY_ITEM,
  type KeychainBackend,
} from "../src/daemon/keychain/keychain-backend.js";
import {
  KeychainUnavailableError,
  KeychainUnavailableReason,
} from "../src/daemon/keychain/keychain-errors.js";
import { KeychainSafeStorage } from "../src/daemon/keychain/keychain-safe-storage.js";
import {
  configureAgentMonitorHooksStore,
  isAgentMonitorHooksEnabled,
} from "../src/main/agent-monitor/agent-monitor-hooks.js";
import { GatewaySigningKeyStore } from "../src/main/command-signing/gateway-signing-key-store.js";
import { wireOrgDirectoryPersistence } from "../src/main/session/wire-org-directory-persistence.js";
import { NodeUuidStore } from "../src/main/util/node-uuid-store.js";
import { PersistentStoreCwdRequiredError } from "../src/main/util/persistent-store.js";

const GATEWAY_ID = "gw-daemon-1";
const GATEWAY_STORE_FILE = "desktop-gateway-signing-keys.json";

let root = "";
let paths: DaemonPathsInput;
let desktopUserData = "";

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "daemon-stores-"));
  paths = {
    platform: process.platform,
    homeDir: path.join(root, "home"),
    env: {},
  };
  [desktopUserData] = desktopUserDataDirs(paths);
  electronAccess.userData = desktopUserData;
  electronAccess.getPathCalls.length = 0;
  electronAccess.loadCalls = 0;
  openedStorePaths.length = 0;
  fs.mkdirSync(desktopUserData, { recursive: true });
  fs.writeFileSync(
    path.join(desktopUserData, GATEWAY_STORE_FILE),
    JSON.stringify({
      encryptedPrivateKeysByGatewayId: { [GATEWAY_ID]: "ZGVza3RvcC1vbmx5" },
    })
  );
  fs.writeFileSync(path.join(desktopUserData, "desktop-settings.json"), "{}");
});

afterEach(() => {
  configureAgentMonitorHooksStore({ cwd: undefined });
  fs.rmSync(root, { recursive: true, force: true });
});

describe("daemon stores live in the daemon data dir, never Desktop's userData (ISS-13454)", () => {
  test("every store the daemon opens resolves under its own home and none under app.getPath('userData')", async () => {
    const before = snapshot(desktopUserData);
    const dataDir = resolveDaemonHome(paths);
    const stores = createDaemonStores({
      dataDir,
      safeStorage: new KeychainSafeStorage(
        memoryKeychain(),
        DAEMON_STORE_KEY_ITEM
      ),
    });

    stores.settingsStore.setApiOrigin("https://api.example.test");
    stores.settingsStore.getSignOutCleanupState().markPending();
    stores.apiKeyStore.setApiKey("sk_live_daemon");
    stores.desktopSessionStore.setSession({
      refreshToken: "refresh",
      refreshTokenExpiresAt: "2026-12-01T00:00:00.000Z",
      userId: "user",
      organizationId: "org",
      gatewayId: GATEWAY_ID,
    });
    assert.equal(
      stores.gatewaySigningKeyStore.getOrCreate(GATEWAY_ID).ok,
      true
    );
    stores.nodeUuidStore.getOrCreateNodeUuid();
    stores.anthropicAdminKeyStore.setKey("sk-ant-admin");
    stores.openAiAdminKeyStore.setKey("sk-openai-admin");
    isAgentMonitorHooksEnabled();
    await wireOrgDirectoryPersistence({ cwd: stores.orgDirectoryCwd });

    assert.deepEqual(
      [...new Set(openedStorePaths.map((file) => path.basename(file)))].sort(),
      [
        "agent-monitor-hooks.json",
        "desktop-admin-secrets.json",
        "desktop-gateway-signing-keys.json",
        "desktop-node-identity.json",
        "desktop-secrets.json",
        "desktop-session.json",
        "desktop-settings.json",
        "desktop-sign-out-cleanup.json",
        "org-directory-cache.json",
      ]
    );
    for (const file of openedStorePaths) {
      assert.equal(path.dirname(file), dataDir, file);
      for (const desktopDir of desktopUserDataDirs(paths)) {
        assert.ok(!file.startsWith(`${desktopDir}${path.sep}`), file);
      }
    }
    assert.deepEqual(electronAccess.getPathCalls, []);
    assert.equal(electronAccess.loadCalls, 0);
    assert.deepEqual(snapshot(desktopUserData), before);
  });

  test("a keychain that refuses never regenerates the daemon's device key, and Desktop's key file is untouched", () => {
    const desktopBefore = snapshot(desktopUserData);
    const dataDir = resolveDaemonHome(paths);
    const keychain = memoryKeychain();
    const created = new GatewaySigningKeyStore({
      cwd: dataDir,
      safeStorage: new KeychainSafeStorage(keychain, DAEMON_STORE_KEY_ITEM),
    }).getOrCreate(GATEWAY_ID);
    assert.equal(created.ok, true);
    const daemonFile = path.join(dataDir, GATEWAY_STORE_FILE);
    const daemonBefore = fs.readFileSync(daemonFile, "utf8");

    keychain.refuse = true;
    const reopened = new GatewaySigningKeyStore({
      cwd: dataDir,
      safeStorage: new KeychainSafeStorage(keychain, DAEMON_STORE_KEY_ITEM),
    }).getOrCreate(GATEWAY_ID);

    assert.deepEqual(reopened, {
      ok: false,
      reason: "safe_storage_unavailable",
    });
    assert.equal(fs.readFileSync(daemonFile, "utf8"), daemonBefore);
    assert.deepEqual(snapshot(desktopUserData), desktopBefore);
  });

  test("the daemon's key decrypts its own ciphertext across instances and is cached after the first read", () => {
    const keychain = memoryKeychain();
    const first = new KeychainSafeStorage(keychain, DAEMON_STORE_KEY_ITEM);
    const sealed = first.encryptString("secret-value");

    const second = new KeychainSafeStorage(keychain, DAEMON_STORE_KEY_ITEM);
    assert.equal(second.isEncryptionAvailable(), true);
    keychain.refuse = true;
    assert.equal(second.decryptString(sealed), "secret-value");
  });

  test("a malformed keychain item is unavailable, not absent, so no fresh key is minted over it", () => {
    const keychain = memoryKeychain();
    keychain.items.set(DAEMON_STORE_KEY_ITEM.account, "too-short");
    const safeStorage = new KeychainSafeStorage(
      keychain,
      DAEMON_STORE_KEY_ITEM
    );

    assert.equal(safeStorage.isEncryptionAvailable(), false);
    assert.throws(
      () => safeStorage.encryptString("x"),
      (error: unknown) =>
        error instanceof KeychainUnavailableError &&
        error.reason === KeychainUnavailableReason.MalformedKey
    );
    assert.equal(keychain.writes, 0);
  });

  test("outside Electron a store without an explicit cwd refuses to open instead of falling back", () => {
    assert.throws(() => new NodeUuidStore(), PersistentStoreCwdRequiredError);
    assert.throws(
      () => new NodeUuidStore({ cwd: "relative/dir" }),
      PersistentStoreCwdRequiredError
    );
    assert.deepEqual(electronAccess.getPathCalls, []);
  });
});

type MemoryKeychain = KeychainBackend & {
  items: Map<string, string>;
  refuse: boolean;
  writes: number;
};

function memoryKeychain(): MemoryKeychain {
  const keychain: MemoryKeychain = {
    items: new Map(),
    refuse: false,
    writes: 0,
    read(item) {
      if (keychain.refuse) {
        throw new KeychainUnavailableError(
          KeychainUnavailableReason.ServiceUnavailable,
          "locked"
        );
      }
      return keychain.items.get(item.account) ?? null;
    },
    write(item, secret) {
      if (keychain.refuse) {
        throw new KeychainUnavailableError(
          KeychainUnavailableReason.ServiceUnavailable
        );
      }
      keychain.writes += 1;
      keychain.items.set(item.account, secret);
    },
    delete(item) {
      keychain.items.delete(item.account);
    },
  };
  return keychain;
}

function snapshot(dir: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const entry of fs.readdirSync(dir, { recursive: true })) {
    const full = path.join(dir, String(entry));
    if (fs.statSync(full).isFile()) {
      result[String(entry)] = fs.readFileSync(full, "utf8");
    }
  }
  return result;
}
