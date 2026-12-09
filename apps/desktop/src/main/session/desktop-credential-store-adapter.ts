import type { ConnectionSecurityStatus } from "../../shared/connection-security.js";
import type {
  GatewaySigningKeyResult,
  GatewaySigningKeyStore,
} from "../command-signing/gateway-signing-key-store.js";
import type {
  ApiKeyProvenance,
  ApiKeyStore,
} from "../settings/api-key-store.js";
import { resolveConnectionSecurityStatus } from "../settings/connection-security-status.js";
import type { SavedConfigManagedPatch } from "../settings/saved-config.js";
import type { SettingsStore } from "../settings/settings-store.js";
import type { DesktopDeviceDescriptor } from "./desktop-session-manager-types.js";

type DesktopCredentialStoreAdapterDeps = {
  settingsStore: SettingsStore;
  apiKeyStore: ApiKeyStore;
  gatewaySigningKeyStore: GatewaySigningKeyStore;
  getActiveGatewayId: () => string;
  getDesktopVersion: () => string;
  getMachineName: () => string;
  getPlatform: () => string;
};

export class DesktopCredentialStoreAdapter {
  private readonly deps: DesktopCredentialStoreAdapterDeps;

  constructor(deps: DesktopCredentialStoreAdapterDeps) {
    this.deps = deps;
  }

  getOrCreateSigningKey(): GatewaySigningKeyResult {
    const gatewayId = this.deps.getActiveGatewayId();
    const result = this.deps.gatewaySigningKeyStore.getOrCreate(gatewayId);
    if (result.ok) {
      this.persistManagedMetadata({
        gatewayId,
        gatewayPublicKeyPem: result.keyPair.publicKeySpkiPem,
        desktopSecurityUpgradeProtocolVersion: 1,
      });
    }
    return result;
  }

  getUpgradeCapableGatewayId(): string | null {
    const result = this.getOrCreateSigningKey();
    return result.ok ? result.keyPair.gatewayId : null;
  }

  resolveDeviceDescriptor(): DesktopDeviceDescriptor {
    const result = this.getOrCreateSigningKey();
    if (!result.ok) {
      throw new Error(`Desktop signing key unavailable: ${result.reason}`);
    }
    return {
      gatewayId: result.keyPair.gatewayId,
      gatewayPublicKeyPem: result.keyPair.publicKeySpkiPem,
      machineName: this.deps.getMachineName(),
      platform: this.deps.getPlatform(),
      desktopVersion: this.deps.getDesktopVersion(),
    };
  }

  persistActiveProfileKey(apiKey: string, provenance: ApiKeyProvenance): void {
    const activeConfig = this.deps.settingsStore.getActiveConfig();
    if (!activeConfig) {
      return;
    }
    this.deps.apiKeyStore.saveProfileKey(activeConfig.id, apiKey, provenance);
    this.persistManagedMetadata({ apiKeySource: provenance });
  }

  persistManagedMetadata(patch: SavedConfigManagedPatch): void {
    this.deps.settingsStore.updateActiveConfigManagedMetadata(patch);
  }

  getConnectionSecurityStatus(): ConnectionSecurityStatus {
    return resolveConnectionSecurityStatus(
      this.deps.apiKeyStore.getStatus(),
      () =>
        this.deps.gatewaySigningKeyStore.load(this.deps.getActiveGatewayId()).ok
    );
  }
}
