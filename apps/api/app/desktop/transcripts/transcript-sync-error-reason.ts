export const TranscriptSyncErrorReason = {
  Forbidden: "forbidden",
  RateLimited: "rate_limited",
  InvalidRequest: "invalid_request",
  StaleUpload: "stale_upload",
  UpstreamUnavailable: "upstream_unavailable",
  UpstreamNotConfigured: "upstream_not_configured",
} as const;
export type TranscriptSyncErrorReason =
  (typeof TranscriptSyncErrorReason)[keyof typeof TranscriptSyncErrorReason];
