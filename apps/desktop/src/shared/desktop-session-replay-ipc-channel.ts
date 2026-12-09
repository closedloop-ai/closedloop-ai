export const DesktopSessionReplayIpcChannel = {
  ReportRecording: "desktop:report-replay-recording",
} as const;
export type DesktopSessionReplayIpcChannel =
  (typeof DesktopSessionReplayIpcChannel)[keyof typeof DesktopSessionReplayIpcChannel];
