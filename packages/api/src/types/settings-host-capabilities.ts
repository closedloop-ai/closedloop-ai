import type { DataSyncLevel } from "./data-sync-level.ts";
import { SettingsPanelHost } from "./settings-panel.ts";

export const SettingsLocalDeviceStatus = {
  Ready: "ready",
  Unavailable: "unavailable",
  Error: "error",
} as const;

export type SettingsLocalDeviceStatus =
  (typeof SettingsLocalDeviceStatus)[keyof typeof SettingsLocalDeviceStatus];

export const SettingsLocalDeviceReason = {
  NotDesktopHost: "not-desktop-host",

  BridgeUnavailable: "bridge-unavailable",

  ReadFailed: "read-failed",

  MalformedPayload: "malformed-payload",
} as const;

export type SettingsLocalDeviceReason =
  (typeof SettingsLocalDeviceReason)[keyof typeof SettingsLocalDeviceReason];

/**
 * The host-local facts themselves.
 *
 * Omit `computeTargetId` when neither the live nor retained identity is known
 * for the signed-in account. The row is fetched and authorized through the
 * cloud API. `machineName` remains the fallback when the ID is unavailable.
 */
export type SettingsLocalDeviceSnapshot = {
  machineName: string;
  platform: string;
  appVersion: string;
  gatewayPort: number;

  gatewayReachable: boolean;
  computeTargetId?: string;
};

export type SettingsLocalDeviceProjection =
  | {
      status: typeof SettingsLocalDeviceStatus.Ready;
      snapshot: SettingsLocalDeviceSnapshot;
    }
  | {
      status:
        | typeof SettingsLocalDeviceStatus.Unavailable
        | typeof SettingsLocalDeviceStatus.Error;
      reason: SettingsLocalDeviceReason;
    };

export type SettingsHostCapabilities = {
  host: SettingsPanelHost;
  localDevice: SettingsLocalDeviceProjection;
};

export function settingsLocalDeviceReady(
  snapshot: SettingsLocalDeviceSnapshot
): SettingsLocalDeviceProjection {
  return { status: SettingsLocalDeviceStatus.Ready, snapshot };
}

export function settingsLocalDeviceUnavailable(
  reason: SettingsLocalDeviceReason
): SettingsLocalDeviceProjection {
  return { status: SettingsLocalDeviceStatus.Unavailable, reason };
}

export function settingsLocalDeviceError(
  reason: SettingsLocalDeviceReason
): SettingsLocalDeviceProjection {
  return { status: SettingsLocalDeviceStatus.Error, reason };
}

export const WEB_SETTINGS_HOST_CAPABILITIES: SettingsHostCapabilities =
  Object.freeze({
    host: SettingsPanelHost.Web,
    localDevice: Object.freeze(
      settingsLocalDeviceUnavailable(SettingsLocalDeviceReason.NotDesktopHost)
    ),
  });

export type SettingsLocalSyncPolicyProjection =
  | {
      status: typeof SettingsLocalDeviceStatus.Ready;
      level: DataSyncLevel;
      recorded: boolean;
    }
  | {
      status:
        | typeof SettingsLocalDeviceStatus.Unavailable
        | typeof SettingsLocalDeviceStatus.Error;
      reason: SettingsLocalDeviceReason;
    };

export function settingsLocalSyncPolicyReady(
  level: DataSyncLevel,
  recorded = true
): SettingsLocalSyncPolicyProjection {
  return { status: SettingsLocalDeviceStatus.Ready, level, recorded };
}

export function settingsLocalSyncPolicyUnavailable(
  reason: SettingsLocalDeviceReason
): SettingsLocalSyncPolicyProjection {
  return { status: SettingsLocalDeviceStatus.Unavailable, reason };
}

export function settingsLocalSyncPolicyError(
  reason: SettingsLocalDeviceReason
): SettingsLocalSyncPolicyProjection {
  return { status: SettingsLocalDeviceStatus.Error, reason };
}
