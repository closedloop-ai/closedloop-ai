export const SeedFailureReason = {
  HostNotAllowed: "host_not_allowed",
  NotAPreviewSchema: "not_a_preview_schema",
  AlreadyRunning: "already_running",
  Failed: "failed",
} as const;

export type SeedFailureReason =
  (typeof SeedFailureReason)[keyof typeof SeedFailureReason];
