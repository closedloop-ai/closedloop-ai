import { DesktopDevModeIpcChannel } from "../../shared/desktop-dev-mode-channel.js";
import { isTrustedIpcSender } from "./ipc-trusted-sender.js";

type IpcMainLike = {
  handle: (
    channel: string,
    listener: (event: unknown, ...args: unknown[]) => unknown
  ) => void;
};

type DesktopDevModeIpcDeps = {
  isTrustedSender: (sender: unknown) => boolean;
  setOverrides: (payload: unknown) => void;
  readCheckedKeys: () => string[];
};

export function registerDesktopDevModeIpcHandlers(
  ipcMainLike: IpcMainLike,
  deps: DesktopDevModeIpcDeps
): void {
  ipcMainLike.handle(
    DesktopDevModeIpcChannel.SetFeatureFlagOverrides,
    (event, payload) => {
      if (!isTrustedIpcSender(deps.isTrustedSender, event)) {
        return false;
      }
      deps.setOverrides(payload);
      return true;
    }
  );

  ipcMainLike.handle(
    DesktopDevModeIpcChannel.GetCheckedFeatureFlags,
    (event) =>
      isTrustedIpcSender(deps.isTrustedSender, event)
        ? deps.readCheckedKeys()
        : []
  );
}
