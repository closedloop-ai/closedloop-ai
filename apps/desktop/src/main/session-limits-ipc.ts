import {
  SessionLimitsIpcChannel,
  type SessionLimitsSnapshot,
  type StatuslineCaptureResult,
} from "../shared/session-limits-channel.js";
import { assertTrustedIpcSender } from "./ipc/ipc-trusted-sender.js";
import {
  type SessionLimitsSnapshotStore,
  sessionLimitsSnapshotStore,
} from "./session-limits/snapshot-store.js";

type IpcMainLike = {
  handle: (
    channel: SessionLimitsIpcChannel,
    listener: (event: unknown, ...args: unknown[]) => unknown
  ) => void;
};

export type SessionLimitsIpcDeps = {
  isTrustedSender: (sender: unknown) => boolean;
  isGoldenMode: () => boolean;
  snapshotStore?: SessionLimitsSnapshotStore;
  now?: () => number;
};

export function registerSessionLimitsIpcHandlers(
  ipcMain: IpcMainLike,
  deps: SessionLimitsIpcDeps
): void {
  const snapshotStore = deps.snapshotStore ?? sessionLimitsSnapshotStore;
  const now = deps.now ?? Date.now;
  ipcMain.handle(
    SessionLimitsIpcChannel.Get,
    (event): Promise<SessionLimitsSnapshot | null> => {
      const sender =
        event && typeof event === "object"
          ? (event as { sender?: unknown }).sender
          : undefined;
      if (!deps.isTrustedSender(sender)) {
        return Promise.resolve(null);
      }
      try {
        return Promise.resolve(snapshotStore.resolve(now()));
      } catch {
        return Promise.resolve(null);
      }
    }
  );

  ipcMain.handle(
    SessionLimitsIpcChannel.GetStatuslineCaptureEnabled,
    async (event) => {
      assertTrustedIpcSender(deps.isTrustedSender, event);
      const { isStatuslineCaptureEnabled } = await import(
        "./session-limits/statusline-capture-install.js"
      );
      return isStatuslineCaptureEnabled();
    }
  );

  ipcMain.handle(
    SessionLimitsIpcChannel.SetStatuslineCaptureEnabled,
    async (event, enabled): Promise<StatuslineCaptureResult> => {
      assertTrustedIpcSender(deps.isTrustedSender, event);
      if (deps.isGoldenMode()) {
        return {
          ok: false,
          enabled: false,
          error: "Golden mode: statusline capture is disabled.",
        };
      }
      const { setStatuslineCaptureEnabled } = await import(
        "./session-limits/statusline-capture-install.js"
      );
      return setStatuslineCaptureEnabled(enabled === true);
    }
  );
}
