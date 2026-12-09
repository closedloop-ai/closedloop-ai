import type { DesktopExistingUserResolution } from "../../shared/contracts.js";
import { assertTrustedIpcSender } from "./ipc-trusted-sender.js";

export const DESKTOP_EXISTING_USER_RESOLUTION_CHANGED_CHANNEL =
  "desktop:existing-user-resolution-changed";

export const DesktopExistingUserIpcChannel = {
  GetResolution: "desktop:get-existing-user-resolution",
  DismissPrompt: "desktop:dismiss-existing-user-prompt",
} as const;

export type DesktopExistingUserIpcChannel =
  (typeof DesktopExistingUserIpcChannel)[keyof typeof DesktopExistingUserIpcChannel];

export const DESKTOP_EXISTING_USER_IPC_CHANNELS = Object.values(
  DesktopExistingUserIpcChannel
);

export type DesktopExistingUserManagerPort = {
  getExistingUserResolution: () => DesktopExistingUserResolution;
  dismissExistingUserPrompt: () => void;
};

export type DesktopExistingUserIpcDeps = {
  isTrustedSender: (sender: unknown) => boolean;
  manager: DesktopExistingUserManagerPort;
};

type IpcMainLike = {
  handle: (
    channel: DesktopExistingUserIpcChannel,
    listener: (event: unknown) => unknown
  ) => void;
};

export function registerDesktopExistingUserIpcHandlers(
  ipcMain: IpcMainLike,
  deps: DesktopExistingUserIpcDeps
): void {
  ipcMain.handle(
    DesktopExistingUserIpcChannel.GetResolution,
    (event): DesktopExistingUserResolution => {
      assertTrustedIpcSender(deps.isTrustedSender, event);
      return deps.manager.getExistingUserResolution();
    }
  );

  ipcMain.handle(DesktopExistingUserIpcChannel.DismissPrompt, (event): void => {
    assertTrustedIpcSender(deps.isTrustedSender, event);
    deps.manager.dismissExistingUserPrompt();
  });
}
