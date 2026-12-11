import type { DesktopSessionStore } from "../main/session/desktop-session-store.js";
import {
  normalizeAndValidateOrigin,
  normalizeWebAppOrigin,
} from "../main/settings/origin-policy.js";
import type { SafeStorageLike } from "../main/util/electron-safe-storage.js";
import { DaemonDeviceIdentity } from "./daemon-device-identity.js";
import { resolveDaemonHome } from "./daemon-paths.js";
import { createDaemonStores, type DaemonStores } from "./daemon-stores.js";
import { createDaemonKeychainSafeStorage } from "./keychain/keychain-safe-storage.js";

export type DaemonSafeStorage = SafeStorageLike & {
  destroyKey(): void;
  forgetKey(): void;
};

export type DaemonAuthContextOptions = {
  dataDir?: string;
  safeStorage?: DaemonSafeStorage;
};

export type DaemonAuthContext = {
  dataDir: string;
  safeStorage: DaemonSafeStorage;
  stores: DaemonStores;
  sessionStore: DesktopSessionStore;
  identity: DaemonDeviceIdentity;
  resolveApiOrigin: () => string;
  resolveWebAppOrigin: () => string;
};

export function openDaemonAuthContext(
  options: DaemonAuthContextOptions = {}
): DaemonAuthContext {
  const dataDir = options.dataDir ?? resolveDaemonHome();
  const safeStorage =
    options.safeStorage ??
    createDaemonKeychainSafeStorage(process.platform, dataDir);
  const stores = createDaemonStores({ dataDir, safeStorage });
  return {
    dataDir,
    safeStorage,
    stores,
    sessionStore: stores.desktopSessionStore,
    identity: new DaemonDeviceIdentity({
      dataDir,
      signingKeyStore: stores.gatewaySigningKeyStore,
    }),
    resolveApiOrigin: () =>
      normalizeAndValidateOrigin(stores.settingsStore.getApiOrigin()),
    resolveWebAppOrigin: () =>
      normalizeWebAppOrigin(stores.settingsStore.getWebAppOrigin()),
  };
}
