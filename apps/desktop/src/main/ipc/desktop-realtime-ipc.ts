import type {
  Event as ElectronEvent,
  WebContents,
  WebContentsDidStartNavigationEventParams,
} from "electron";
import { desktopRealtimeChannelRequestSchema } from "../../shared/desktop-realtime-contract.js";
import { DesktopRealtimeIpcChannel } from "../../shared/desktop-realtime-ipc-channel.js";
import { DesktopRendererEventChannel } from "../../shared/desktop-renderer-event-channel.js";
import type {
  DesktopRealtimeHolder,
  DesktopRealtimeHost,
} from "../realtime/desktop-realtime-host.js";
import { assertTrustedIpcSender } from "./ipc-trusted-sender.js";
import { sendToRendererContents } from "./renderer-ipc.js";

type IpcMainLike = {
  handle: (
    channel: string,
    listener: (event: { sender: WebContents }, payload?: unknown) => unknown
  ) => void;
};

export type DesktopRealtimeIpcDeps = {
  isTrustedSender: (sender: unknown) => boolean;
  host: Pick<DesktopRealtimeHost, "join" | "leave" | "release">;
};

export function registerDesktopRealtimeIpcHandlers(
  ipcMain: IpcMainLike,
  deps: DesktopRealtimeIpcDeps
): void {
  const tracked = new WeakSet<WebContents>();
  const holderFor = (sender: WebContents): DesktopRealtimeHolder => {
    if (!tracked.has(sender)) {
      tracked.add(sender);
      const id = sender.id;
      releaseOnTeardown(sender, () => deps.host.release(id));
    }
    return {
      id: sender.id,
      send: (event) =>
        sendToRendererContents(
          sender,
          DesktopRendererEventChannel.Realtime,
          event
        ),
    };
  };

  ipcMain.handle(DesktopRealtimeIpcChannel.Join, (event, payload) => {
    assertTrustedIpcSender(deps.isTrustedSender, event);
    const request = desktopRealtimeChannelRequestSchema.safeParse(payload);
    if (!request.success) {
      return;
    }
    return deps.host.join(holderFor(event.sender), request.data.channel);
  });

  ipcMain.handle(DesktopRealtimeIpcChannel.Leave, (event, payload) => {
    assertTrustedIpcSender(deps.isTrustedSender, event);
    const request = desktopRealtimeChannelRequestSchema.safeParse(payload);
    if (request.success) {
      deps.host.leave(event.sender.id, request.data.channel);
    }
  });
}

function releaseOnTeardown(sender: WebContents, release: () => void): void {
  sender.once("destroyed", release);
  sender.on("render-process-gone", release);
  sender.on(
    "did-start-navigation",
    (details: ElectronEvent<WebContentsDidStartNavigationEventParams>) => {
      if (details.isMainFrame && !details.isSameDocument) {
        release();
      }
    }
  );
}
