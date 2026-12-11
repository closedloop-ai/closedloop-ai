export const LogsActivityIpcChannel = {
  GetLogs: "desktop:get-logs",
  ClearLogs: "desktop:clear-logs",
  GetLogFilePath: "desktop:get-log-file-path",
  OpenLogFile: "desktop:open-log-file",
} as const;

export type LogsActivityIpcChannel =
  (typeof LogsActivityIpcChannel)[keyof typeof LogsActivityIpcChannel];
