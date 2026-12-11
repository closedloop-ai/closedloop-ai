export const DESKTOP_PLUGIN_VERSION_HEADER = "x-desktop-plugin-version";

export const DesktopWriteLaneRejectReason = {
  AnalyticsUnavailable: "analytics_unavailable",
  CaptureFailed: "capture_failed",
  FeatureDisabled: "feature_disabled",
  GenerationConflict: "generation_conflict",
  IngestionFailed: "ingestion_failed",
  InternalError: "internal_error",
  PartConflict: "part_conflict",
  ProtocolUnsupported: "protocol_unsupported",
  RateLimited: "rate_limited",
  SchemaVersionUnsupported: "schema_version_unsupported",
  SessionMissing: "session_missing",
  TargetNotOwned: "target_not_owned",
  ValidationFailed: "validation_failed",
} as const;
export type DesktopWriteLaneRejectReason =
  (typeof DesktopWriteLaneRejectReason)[keyof typeof DesktopWriteLaneRejectReason];

export const DesktopWriteLaneRestErrorCode = {
  InternalError: DesktopWriteLaneRejectReason.InternalError,
  TargetNotOwned: DesktopWriteLaneRejectReason.TargetNotOwned,
  ValidationFailed: DesktopWriteLaneRejectReason.ValidationFailed,
} as const;
export type DesktopWriteLaneRestErrorCode =
  (typeof DesktopWriteLaneRestErrorCode)[keyof typeof DesktopWriteLaneRestErrorCode];

export const DesktopAnalyticsRestErrorCode = {
  ...DesktopWriteLaneRestErrorCode,
  AnalyticsUnavailable: DesktopWriteLaneRejectReason.AnalyticsUnavailable,
  CaptureFailed: DesktopWriteLaneRejectReason.CaptureFailed,
  FeatureDisabled: DesktopWriteLaneRejectReason.FeatureDisabled,
  RateLimited: DesktopWriteLaneRejectReason.RateLimited,
} as const;
export type DesktopAnalyticsRestErrorCode =
  (typeof DesktopAnalyticsRestErrorCode)[keyof typeof DesktopAnalyticsRestErrorCode];

export const DesktopComponentsSyncRestErrorCode = {
  ...DesktopWriteLaneRestErrorCode,
  SchemaVersionUnsupported:
    DesktopWriteLaneRejectReason.SchemaVersionUnsupported,
} as const;
export type DesktopComponentsSyncRestErrorCode =
  (typeof DesktopComponentsSyncRestErrorCode)[keyof typeof DesktopComponentsSyncRestErrorCode];

export const DesktopAgentComponentInvocationSyncRestErrorCode = {
  FeatureDisabled: DesktopWriteLaneRejectReason.FeatureDisabled,
  TargetNotOwned: DesktopWriteLaneRejectReason.TargetNotOwned,
} as const;
export type DesktopAgentComponentInvocationSyncRestErrorCode =
  (typeof DesktopAgentComponentInvocationSyncRestErrorCode)[keyof typeof DesktopAgentComponentInvocationSyncRestErrorCode];
