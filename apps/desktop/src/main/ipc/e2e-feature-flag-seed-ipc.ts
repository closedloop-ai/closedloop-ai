import type { DesktopFeatureFlagAssignment } from "@repo/api/src/types/desktop-feature-flags";
import { DesktopFeatureFlagsIpcChannel } from "../../shared/desktop-feature-flags-channel.js";
import { readE2eFeatureFlagAssignment } from "../lifecycle/e2e-feature-flag-assignment.js";
import { isTrustedIpcSender } from "./ipc-trusted-sender.js";

type IpcMainLike = {
  handle: (
    channel: string,
    listener: (event: unknown, ...args: unknown[]) => unknown
  ) => void;
};

type E2eFeatureFlagSeedIpcDeps = {
  isTrustedSender: (sender: unknown) => boolean;
  isPackaged: () => boolean;
  getArgv: () => readonly string[];
  getUserDataPath: () => string;
};

export function registerE2eFeatureFlagSeedIpcHandler(
  ipcMainLike: IpcMainLike,
  deps: E2eFeatureFlagSeedIpcDeps
): void {
  ipcMainLike.handle(
    DesktopFeatureFlagsIpcChannel.GetE2eSeed,
    (event): DesktopFeatureFlagAssignment | null => {
      if (!isTrustedIpcSender(deps.isTrustedSender, event)) {
        return null;
      }
      const isPackaged = deps.isPackaged();
      if (isPackaged) {
        return null;
      }
      return readE2eFeatureFlagAssignment(deps.getArgv(), {
        isPackaged,
        userDataPath: deps.getUserDataPath(),
      });
    }
  );
}
