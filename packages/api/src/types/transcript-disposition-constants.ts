export const TranscriptDisposition = {
  Synced: "synced",
  Stale: "stale",
  Syncing: "syncing",
  FailedTransient: "failedTransient",
  FailedPermanent: "failedPermanent",
  NeverExpected: "neverExpected",
} as const;
export type TranscriptDisposition =
  (typeof TranscriptDisposition)[keyof typeof TranscriptDisposition];
