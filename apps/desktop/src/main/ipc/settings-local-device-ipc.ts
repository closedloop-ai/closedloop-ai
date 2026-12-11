import type { SettingsLocalDeviceSnapshot } from "@repo/api/src/types/settings-host-capabilities";
import { SETTINGS_LOCAL_DEVICE_CHANNEL } from "../../shared/settings-local-device-contract.js";
import { assertTrustedIpcSender } from "./ipc-trusted-sender.js";

type IpcMainLike = {
  handle: (
    channel: typeof SETTINGS_LOCAL_DEVICE_CHANNEL,
    listener: (event: unknown, ...args: unknown[]) => unknown
  ) => void;
};

export type SettingsLocalDeviceIpcDeps = {
  isTrustedSender: (sender: unknown) => boolean;
  getMachineName: () => string;
  getPlatform: () => string;
  getAppVersion: () => string;
  getActivePort: () => number;
  isServerAlive: () => boolean;
  /** The live or verified retained cloud target for the signed-in account. */
  getComputeTargetId: () => string | null;
};

export function buildSettingsLocalDeviceSnapshot(
  deps: SettingsLocalDeviceIpcDeps
): SettingsLocalDeviceSnapshot {
  const computeTargetId = deps.getComputeTargetId();
  return {
    machineName: deps.getMachineName(),
    platform: deps.getPlatform(),
    appVersion: deps.getAppVersion(),
    gatewayPort: deps.getActivePort(),
    gatewayReachable: deps.isServerAlive(),
    ...(computeTargetId ? { computeTargetId } : {}),
  };
}

export function registerSettingsLocalDeviceIpcHandlers(
  ipcMainLike: IpcMainLike,
  deps: SettingsLocalDeviceIpcDeps
): void {
  ipcMainLike.handle(SETTINGS_LOCAL_DEVICE_CHANNEL, (event) => {
    assertTrustedIpcSender(deps.isTrustedSender, event);
    return buildSettingsLocalDeviceSnapshot(deps);
  });
}
