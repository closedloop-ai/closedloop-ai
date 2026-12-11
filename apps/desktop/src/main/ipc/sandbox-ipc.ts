import { dialog } from "electron";
import { SandboxIpcChannel } from "../../shared/sandbox-ipc-channel.js";
import { assertTrustedIpcSender } from "./ipc-trusted-sender.js";
import { inspectSandboxPath } from "./sandbox-inspect.js";

type IpcMainLike = {
  handle: (
    channel: SandboxIpcChannel,
    listener: (event: unknown, ...args: unknown[]) => unknown
  ) => void;
};

type SandboxIpcDeps = {
  isTrustedSender: (sender: unknown) => boolean;
};

export function registerSandboxIpcHandlers(
  ipcMainLike: IpcMainLike,
  deps: SandboxIpcDeps
): void {
  ipcMainLike.handle(SandboxIpcChannel.PickSandboxDirectory, async (event) => {
    assertTrustedIpcSender(deps.isTrustedSender, event);
    const result = await dialog.showOpenDialog({
      properties: ["openDirectory", "createDirectory"],
    });
    if (result.canceled || result.filePaths.length === 0) {
      return null;
    }
    return inspectSandboxPath(result.filePaths[0]);
  });
  ipcMainLike.handle(
    SandboxIpcChannel.InspectSandboxPath,
    (event, targetPath) => {
      assertTrustedIpcSender(deps.isTrustedSender, event);
      if (typeof targetPath !== "string") {
        return null;
      }
      const trimmed = targetPath.trim();
      if (!trimmed) {
        return null;
      }
      return inspectSandboxPath(trimmed);
    }
  );
}
