export const RealtimeTokenErrorCode = {
  NotConfigured: "realtime_not_configured",
} as const;
export type RealtimeTokenErrorCode =
  (typeof RealtimeTokenErrorCode)[keyof typeof RealtimeTokenErrorCode];

export const REALTIME_TOKEN_ISSUED_EVENT = "realtime.token.issued";
