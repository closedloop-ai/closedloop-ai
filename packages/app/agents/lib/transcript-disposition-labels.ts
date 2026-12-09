import { TranscriptDisposition } from "@repo/api/src/types/transcript-disposition-constants";

export const TRANSCRIPT_DISPOSITION_LABELS: Record<
  TranscriptDisposition,
  string
> = {
  [TranscriptDisposition.Synced]: "Synced",
  [TranscriptDisposition.Stale]: "Stale",
  [TranscriptDisposition.Syncing]: "Syncing",
  [TranscriptDisposition.FailedTransient]: "Sync failed, retrying",
  [TranscriptDisposition.FailedPermanent]: "Sync failed",
  [TranscriptDisposition.NeverExpected]: "No transcript",
};
