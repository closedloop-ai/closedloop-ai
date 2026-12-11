import type { DesktopSessionReplayBridge } from "../shared/desktop-session-replay-bridge.js";
import { DesktopSessionReplayIpcChannel } from "../shared/desktop-session-replay-ipc-channel.js";

type IpcInvokeLike = {
  invoke: (channel: string, ...args: unknown[]) => Promise<unknown>;
};

export function createDesktopSessionReplayDesktopApi(
  ipcRendererLike: IpcInvokeLike
): Required<DesktopSessionReplayBridge> {
  return {
    reportDesktopReplayRecording: (recording) =>
      ipcRendererLike.invoke(
        DesktopSessionReplayIpcChannel.ReportRecording,
        recording
      ),
  };
}
