import { DesktopRendererEventChannel } from "../../../shared/desktop-renderer-event-channel.js";

export type DbChangedWindow = {
  webContents: {
    isDestroyed: () => boolean;
    send: (
      channel: typeof DesktopRendererEventChannel.DbChanged,
      payload: Record<string, never>
    ) => void;
  };
};

export function notifyDbChanged(window: DbChangedWindow | null): void {
  if (!window) {
    return;
  }
  try {
    const contents = window.webContents;
    if (contents.isDestroyed()) {
      return;
    }
    contents.send(DesktopRendererEventChannel.DbChanged, {});
  } catch {}
}
