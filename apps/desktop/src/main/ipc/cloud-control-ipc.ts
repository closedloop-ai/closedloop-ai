import { CloudControlIpcChannel } from "../../shared/cloud-control-ipc-channel.js";
import { assertTrustedIpcSender } from "./ipc-trusted-sender.js";

type IpcMainLike = {
  handle: (
    channel: CloudControlIpcChannel,
    listener: (event: unknown, ...args: unknown[]) => unknown
  ) => void;
};

type CloudControlIpcDeps = {
  isTrustedSender: (sender: unknown) => boolean;
  getCloudConnectionEnabled: () => boolean;
  setCloudConnectionEnabled: (enabled: boolean) => void;
};

export function registerCloudControlIpcHandlers(
  ipcMainLike: IpcMainLike,
  deps: CloudControlIpcDeps
): void {
  ipcMainLike.handle(CloudControlIpcChannel.GetCloudConnectionEnabled, () =>
    deps.getCloudConnectionEnabled()
  );
  ipcMainLike.handle(
    CloudControlIpcChannel.SetCloudConnectionEnabled,
    (event, enabled) => {
      assertTrustedIpcSender(deps.isTrustedSender, event);
      deps.setCloudConnectionEnabled(Boolean(enabled));
      return { enabled: deps.getCloudConnectionEnabled() };
    }
  );
}
