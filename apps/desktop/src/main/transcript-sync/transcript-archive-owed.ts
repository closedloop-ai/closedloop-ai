/**
 * @file transcript-archive-owed.ts
 * @description ISS-14763: the archive lane's record of a cloud archive left
 * behind its local file. Before this, the cloud's "a verified archive already
 * exists" answer settled such a row `cloudUploaded`: idle, error cleared,
 * indistinguishable from a file the cloud holds in full, so bytes past the
 * archived prefix stayed off the cloud with nothing on the row saying so.
 */
import {
  type TranscriptFingerprint,
  transcriptCursorMatchesComputeTarget,
} from "./transcript-sync-types.js";

/**
 * Why the cloud archive is behind the local file. Persisted on
 * `transcript_sync_state.archive_owed_cause`; values are a stored contract,
 * read back by the one-shot upgrade re-arm.
 */
export const TranscriptArchiveOwedCause = {
  /** One JSONL line is over the redaction adapter's per-line ceiling. */
  LineOverCap: "line_over_cap",
  /**
   * The cloud's archive is behind this file: an attempt the cloud's plan asked
   * for bytes failed, or the terminal skip's `uploaded` answer read behind it.
   */
  BehindVerifiedArchive: "behind_verified_archive",
} as const;
export type TranscriptArchiveOwedCause =
  (typeof TranscriptArchiveOwedCause)[keyof typeof TranscriptArchiveOwedCause];

/**
 * Whether this row's own cursor records redacted bytes the given target's cloud
 * verified. Read by `isUploadedBehindArchive` when the skip answer cannot
 * decide alone: a row with such a prefix is behind an archive, while a cursor
 * at offset 0 records nothing verified and a cursor from another target says
 * nothing about this one.
 */
export function hasVerifiedArchivePrefix(
  fp: Pick<TranscriptFingerprint, "syncedByteOffset" | "syncedComputeTargetId">,
  computeTargetId: string | null
): boolean {
  return (
    computeTargetId !== null &&
    fp.syncedByteOffset > 0 &&
    transcriptCursorMatchesComputeTarget(
      fp.syncedComputeTargetId,
      computeTargetId
    )
  );
}
