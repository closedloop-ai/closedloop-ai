import { Notification } from "electron";

export function showAgentMonitorFailureNotification(reason: string): void {
  new Notification({
    title: "Closedloop Agent Monitor",
    body: reason,
  }).show();
}
