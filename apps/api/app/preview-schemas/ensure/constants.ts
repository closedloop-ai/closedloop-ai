export const EnsureTarget = {
  Preview: "preview",
  Public: "public",
} as const;

export type EnsureTarget = (typeof EnsureTarget)[keyof typeof EnsureTarget];

export const EnsureFailureReason = {
  HostNotAllowed: "host_not_allowed",
  Failed: "failed",
  TimedOut: "timed_out",
  Contended: "contended",
} as const;

export type EnsureFailureReason =
  (typeof EnsureFailureReason)[keyof typeof EnsureFailureReason];

export const ENSURE_ROUTE_CEILING_MS = 300_000;

export const ENSURE_DEADLINE_RESERVE_MS = 10_000;

export const ENSURE_PUBLIC_MIGRATE_ALLOWANCE_MS = 150_000;
