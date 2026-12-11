export const DesktopRealtimeIpcChannel = {
  Join: "desktop:realtime:join",
  Leave: "desktop:realtime:leave",
} as const;

export type DesktopRealtimeIpcChannel =
  (typeof DesktopRealtimeIpcChannel)[keyof typeof DesktopRealtimeIpcChannel];
