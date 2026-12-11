import { Notification } from "electron";
import { gatewayLog } from "../logging/gateway-logger.js";
import type { DesktopWindow } from "../window.js";

export type SessionTerminalNotice = {
  sessionId: string;
  status: string;
};

export function notifySessionTerminal(
  desktopWindow: DesktopWindow,
  notice: SessionTerminalNotice
): void {
  try {
    const errored = notice.status === "error";
    const notification = new Notification({
      title: errored ? "Agent session failed" : "Agent session completed",
      body: errored
        ? "Your agent session ended with an error."
        : "Your agent session finished.",
    });
    notification.on("click", () => {
      desktopWindow.showRoute(
        `/sessions/${encodeURIComponent(notice.sessionId)}`
      );
    });
    notification.show();
  } catch (error) {
    gatewayLog.warn(
      "session-completion-notification",
      error instanceof Error ? error.message : String(error)
    );
  }
}
