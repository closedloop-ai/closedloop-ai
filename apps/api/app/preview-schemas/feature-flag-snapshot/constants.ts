export const FeatureFlagSnapshotFailureReason = {
  HostNotAllowed: "host_not_allowed",
  NotAPreviewSchema: "not_a_preview_schema",
  Failed: "failed",
} as const;

export type FeatureFlagSnapshotFailureReason =
  (typeof FeatureFlagSnapshotFailureReason)[keyof typeof FeatureFlagSnapshotFailureReason];

export const FEATURE_FLAG_SNAPSHOT_REQUEST_MAX_BYTES = 64 * 1024;
