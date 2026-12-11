import type { DataSyncLevel } from "@repo/api/src/types/data-sync-level";
import type {
  SettingsHostCapabilities,
  SettingsLocalDeviceProjection,
  SettingsLocalSyncPolicyProjection,
} from "@repo/api/src/types/settings-host-capabilities";
import { WEB_SETTINGS_HOST_CAPABILITIES } from "@repo/api/src/types/settings-host-capabilities";
import type { SettingsPanelHost } from "@repo/api/src/types/settings-panel";

export type SettingsHostAdapter = {
  host: SettingsPanelHost;

  readLocalDevice: () => Promise<SettingsLocalDeviceProjection>;
  /** Invalidate a mounted local snapshot when the host's target changes. */
  subscribeLocalDevice?: (refresh: () => Promise<boolean>) => () => void;

  localSyncPolicy?: SettingsLocalSyncPolicyCapability;
};

export type SettingsLocalSyncPolicyCapability = {
  read: () => Promise<SettingsLocalSyncPolicyProjection>;
  write: (level: DataSyncLevel) => Promise<SettingsLocalSyncPolicyProjection>;
};

export const webSettingsHostAdapter: SettingsHostAdapter = {
  host: WEB_SETTINGS_HOST_CAPABILITIES.host,
  readLocalDevice: () =>
    Promise.resolve(WEB_SETTINGS_HOST_CAPABILITIES.localDevice),
};

export function toSettingsHostCapabilities(
  host: SettingsPanelHost,
  localDevice: SettingsLocalDeviceProjection
): SettingsHostCapabilities {
  return { host, localDevice };
}
