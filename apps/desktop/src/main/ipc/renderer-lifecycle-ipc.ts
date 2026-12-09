import type { WebContents } from "electron";
import { DesktopRendererEventChannel } from "../../shared/desktop-renderer-event-channel.js";
import { RendererLifecycleIpcChannel } from "../../shared/renderer-lifecycle-ipc-channel.js";
import {
  RendererReadyPhase,
  toRendererReadyPhase,
} from "../../shared/renderer-ready-phase.js";

type IpcMainLike = {
  on: (
    channel: RendererLifecycleIpcChannel,
    listener: (event: { sender: WebContents }, ...args: unknown[]) => void
  ) => void;
};

type RendererLifecycleIpcDeps = {
  isTrustedSender: (sender: WebContents) => boolean;
  handleRendererReady: (sender: WebContents, phase: RendererReadyPhase) => void;
  yieldToMainLoop: () => Promise<void>;
  sendToRenderer: (channel: string, ...args: unknown[]) => boolean;
  isShuttingDown: () => boolean;
  isLocalSessionSourceReady: () => boolean;
  notifyInitialRendererLiveDbIdle: () => void;
  notifyRendererUserInput: () => void;
};

export function registerRendererLifecycleIpcHandlers(
  ipcMainLike: IpcMainLike,
  deps: RendererLifecycleIpcDeps
): void {
  ipcMainLike.on(
    RendererLifecycleIpcChannel.RendererReady,
    async (event, phase) => {
      if (!deps.isTrustedSender(event.sender)) {
        return;
      }
      const readyPhase = toRendererReadyPhase(phase);
      deps.handleRendererReady(event.sender, readyPhase);
      if (readyPhase === RendererReadyPhase.NavigationReady) {
        return;
      }
      await deps.yieldToMainLoop();
      if (
        deps.isShuttingDown() ||
        event.sender.isDestroyed() ||
        !deps.isTrustedSender(event.sender)
      ) {
        return;
      }
      if (!deps.isLocalSessionSourceReady()) {
        return;
      }
      deps.sendToRenderer(DesktopRendererEventChannel.DbReady, {});
      deps.sendToRenderer(DesktopRendererEventChannel.DbChanged, {});
    }
  );
  ipcMainLike.on(RendererLifecycleIpcChannel.RendererLiveDbIdle, (event) => {
    if (!deps.isTrustedSender(event.sender)) {
      return;
    }
    deps.notifyInitialRendererLiveDbIdle();
  });
  ipcMainLike.on(RendererLifecycleIpcChannel.RendererUserInput, (event) => {
    if (!deps.isTrustedSender(event.sender)) {
      return;
    }
    deps.notifyRendererUserInput();
  });
}
