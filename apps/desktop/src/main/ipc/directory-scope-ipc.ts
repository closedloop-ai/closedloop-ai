import { dialog } from "electron";
import {
  DirectoryScopeIpcChannel,
  type DirectoryScopePickPayload,
} from "../../shared/directory-scope-ipc-channel.js";
import { isTccProtectedPath } from "../../shared/sandbox-policy.js";
import { PathReadability } from "../util/path-readability.js";
import { assertTrustedIpcSender } from "./ipc-trusted-sender.js";

type IpcMainLike = {
  handle: (
    channel: DirectoryScopeIpcChannel,
    listener: (event: unknown) => unknown
  ) => void;
};

type DirectoryScopeIpcDeps = {
  isTrustedSender: (sender: unknown) => boolean;
};

export function registerDirectoryScopeIpcHandlers(
  ipcMainLike: IpcMainLike,
  deps: DirectoryScopeIpcDeps
): void {
  ipcMainLike.handle(DirectoryScopeIpcChannel.PickDirectory, async (event) => {
    assertTrustedIpcSender(deps.isTrustedSender, event);
    const result = await dialog.showOpenDialog({
      properties: ["openDirectory"],
    });
    if (result.canceled || result.filePaths.length === 0) {
      return null;
    }
    return await describePick(result.filePaths[0]);
  });
}

async function describePick(path: string): Promise<DirectoryScopePickPayload> {
  const { abbreviateHomePath, checkPathReadableAsync } = await import(
    "../collectors/engine/file-access-probe.js"
  );
  const unreadableByVerdict: Record<
    (typeof PathReadability)[keyof typeof PathReadability],
    boolean
  > = {
    [PathReadability.Readable]: false,
    [PathReadability.Absent]: false,
    [PathReadability.Blocked]: true,
    [PathReadability.Unknown]: true,
  };
  const tccProtected = isTccProtectedPath(path);
  return {
    label: abbreviateHomePath(path),
    path,
    tccProtected,
    unreadable: tccProtected
      ? false
      : unreadableByVerdict[await checkPathReadableAsync(path)],
  };
}
