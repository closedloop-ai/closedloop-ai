export const TranscriptSkipReason = {
  TooLarge: "too_large",
  SourceGone: "source_gone",
  RetriesExhausted: "retries_exhausted",
  MaterializedSourceUnavailable: "materialized_source_unavailable",
  EnvironmentUnavailable: "environment_unavailable",
} as const;
export type TranscriptSkipReason =
  (typeof TranscriptSkipReason)[keyof typeof TranscriptSkipReason];

const TRANSCRIPT_SKIP_REASON_VALUES = new Set<string>(
  Object.values(TranscriptSkipReason)
);

export function toKnownTranscriptSkipReason(
  value: string | null | undefined
): TranscriptSkipReason | null {
  return value != null && TRANSCRIPT_SKIP_REASON_VALUES.has(value)
    ? (value as TranscriptSkipReason)
    : null;
}

export function isRecoverableTranscriptSkipReason(
  reason: TranscriptSkipReason
): boolean {
  switch (reason) {
    case TranscriptSkipReason.MaterializedSourceUnavailable:
    case TranscriptSkipReason.EnvironmentUnavailable:
      return true;
    case TranscriptSkipReason.TooLarge:
    case TranscriptSkipReason.SourceGone:
    case TranscriptSkipReason.RetriesExhausted:
      return false;
    default: {
      const exhaustive: never = reason;
      return exhaustive;
    }
  }
}
