import { SETTINGS_LOCAL_DEVICE_CHANNEL } from "../shared/settings-local-device-contract.js";

type IpcInvokeLike = {
  invoke: (channel: string, ...args: unknown[]) => Promise<unknown>;
};

export function createSettingsLocalDeviceDesktopApi(
  ipcRendererLike: IpcInvokeLike
) {
  return {
    getSettingsLocalDevice: () =>
      ipcRendererLike.invoke(SETTINGS_LOCAL_DEVICE_CHANNEL),
  };
}
