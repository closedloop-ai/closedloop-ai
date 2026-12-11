import { configureAgentMonitorHooksStore } from "../main/agent-monitor/agent-monitor-hooks.js";
import { GatewaySigningKeyStore } from "../main/command-signing/gateway-signing-key-store.js";
import {
  type AdminKeyStore,
  createAnthropicAdminKeyStore,
  createOpenAiAdminKeyStore,
} from "../main/cost/admin-key-store.js";
import { DesktopSessionStore } from "../main/session/desktop-session-store.js";
import { ApiKeyStore } from "../main/settings/api-key-store.js";
import { SettingsStore } from "../main/settings/settings-store.js";
import type { SafeStorageLike } from "../main/util/electron-safe-storage.js";
import { NodeUuidStore } from "../main/util/node-uuid-store.js";

export type DaemonStoresOptions = {
  dataDir: string;
  safeStorage: SafeStorageLike;
};

export type DaemonStores = {
  settingsStore: SettingsStore;
  apiKeyStore: ApiKeyStore;
  desktopSessionStore: DesktopSessionStore;
  gatewaySigningKeyStore: GatewaySigningKeyStore;
  nodeUuidStore: NodeUuidStore;
  anthropicAdminKeyStore: AdminKeyStore;
  openAiAdminKeyStore: AdminKeyStore;
  orgDirectoryCwd: string;
};

export function createDaemonStores(options: DaemonStoresOptions): DaemonStores {
  const { dataDir: cwd, safeStorage } = options;
  configureAgentMonitorHooksStore({ cwd });
  return {
    settingsStore: new SettingsStore({ cwd }),
    apiKeyStore: new ApiKeyStore({ cwd, safeStorage }),
    desktopSessionStore: new DesktopSessionStore({ cwd, safeStorage }),
    gatewaySigningKeyStore: new GatewaySigningKeyStore({ cwd, safeStorage }),
    nodeUuidStore: new NodeUuidStore({ cwd }),
    anthropicAdminKeyStore: createAnthropicAdminKeyStore({ cwd, safeStorage }),
    openAiAdminKeyStore: createOpenAiAdminKeyStore({ cwd, safeStorage }),
    orgDirectoryCwd: cwd,
  };
}
