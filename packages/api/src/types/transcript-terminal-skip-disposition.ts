import { TranscriptDisposition } from "./transcript-disposition-constants.ts";
import { TranscriptSkipReason } from "./transcript-skip-reason-constants.ts";

const TERMINAL_SKIP_DISPOSITIONS: Record<
  TranscriptSkipReason,
  TranscriptDisposition
> = {
  [TranscriptSkipReason.TooLarge]: TranscriptDisposition.FailedPermanent,
  [TranscriptSkipReason.SourceGone]: TranscriptDisposition.FailedPermanent,
  [TranscriptSkipReason.RetriesExhausted]:
    TranscriptDisposition.FailedPermanent,
  [TranscriptSkipReason.MaterializedSourceUnavailable]:
    TranscriptDisposition.Syncing,
  [TranscriptSkipReason.EnvironmentUnavailable]:
    TranscriptDisposition.FailedTransient,
};

export function dispositionForTerminalSkipReason(
  reason: TranscriptSkipReason | null
): TranscriptDisposition {
  if (reason === null) {
    return TranscriptDisposition.FailedPermanent;
  }
  return TERMINAL_SKIP_DISPOSITIONS[reason];
}

export type SessionTranscriptVerdict = {
  disposition: TranscriptDisposition;
  reason: TranscriptSkipReason | null;
};
