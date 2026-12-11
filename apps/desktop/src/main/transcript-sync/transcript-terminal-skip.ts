import { SyncReason } from "@closedloop-ai/telemetry-contract/sync";
import { TranscriptUploadStatus } from "@repo/api/src/types/desktop-transcripts";
import { TranscriptSkipReason } from "@repo/api/src/types/transcript-skip-reason-constants";
import { TranscriptSyncClientError } from "../transcript/desktop-transcripts-client.js";
import {
  hasVerifiedArchivePrefix,
  TranscriptArchiveOwedCause,
} from "./transcript-archive-owed.js";
import { transcriptFailureSyncReason } from "./transcript-failure-classification.js";
import type { TranscriptSyncExecutor } from "./transcript-sync-executor.js";
import type { TranscriptFingerprint } from "./transcript-sync-types.js";

/**
 * ISS-4621: log suffix for the consecutive-failure ladder. Distinguishes a
 * completed dead-letter (the cloud answered the terminal skip `skipped`, or
 * `uploaded` for an archive behind this file, ISS-14763) from one held
 * back because the ack failed — the row stays `failed` and the transition
 * re-runs next drain, which the operator should be able to see in the logs.
 */
export function deadLetterLogSuffix(
  deadEligible: boolean,
  dead: boolean
): string {
  if (!deadEligible) {
    return "";
  }
  return dead ? ", dead-lettered" : ", dead-letter pending cloud ack";
}

/**
 * ISS-4695 (Item 1): emit the caller's terminal skip and classify the server's
 * authoritative answer into the same three outcomes `settleTerminalSkip`
 * (`transcript-terminal-skip-settle.ts`) uses, so this path and the per-attempt
 * terminal path cannot drift:
 *  - `skipped`: the cloud RECORDED the terminal skip (`acked`, status
 *    `skipped`) → the caller may dead-letter the local row. Carries the reason
 *    the server reported PERSISTING, which the version-skew fallback or the
 *    server's own precedence rule can have substituted for the one passed in,
 *    and which is `null` when it kept a label this build cannot name
 *    (ISS-9884).
 *  - `uploaded`: a verified archive already exists — the server refused to mask
 *    readable bytes with a late skip. NOT a failure: the caller settles the row
 *    readable rather than keeping it on the retry ladder (dead-lettering would
 *    project `failedPermanent` for a synced transcript, the ISS-4695 lie).
 *    ISS-14763: except when that archive is behind this file
 *    ({@link isUploadedBehindArchive}): the cloud recorded no skip, and the
 *    caller dead-letters the row with the lane's own reason and the cause.
 *  - `unacknowledged`: `{ acked: false }` (offline / transport error / an
 *    attempt snapshotted under no target, which no cloud is told of) OR any
 *    other version-skewed non-terminal status — ambiguous, so the caller keeps
 *    the row on the retry ladder.
 */
export async function classifyTerminalSkip(
  executor: TranscriptSyncExecutor,
  fp: TranscriptFingerprint,
  attemptComputeTargetId: string | null,
  reason: TranscriptSkipReason
): Promise<TerminalSkipOutcome> {
  const emit = await executor.notifyPermanentSkip(
    fp,
    reason,
    attemptComputeTargetId
  );
  if (!emit.acked) {
    return { kind: "unacknowledged" };
  }
  if (emit.status === TranscriptUploadStatus.Skipped) {
    return { kind: "skipped", reason: emit.reason };
  }
  if (emit.status === TranscriptUploadStatus.Uploaded) {
    return { kind: "uploaded", ...uploadedArchiveFacts(emit) };
  }
  return { kind: "unacknowledged" };
}

export function terminalSkipReasonForBound(
  laneWide: boolean
): TranscriptSkipReason {
  return laneWide
    ? TranscriptSkipReason.EnvironmentUnavailable
    : TranscriptSkipReason.RetriesExhausted;
}

export type TerminalSkipOutcome =
  | { kind: "skipped"; reason: TranscriptSkipReason | null }
  | { kind: "uploaded"; syncedByteOffset?: number; rawSha256?: string }
  | { kind: "unacknowledged" };

/**
 * ISS-8599: the batch-health reason for a failure that did NOT end in a
 * `skipped` terminal skip, a dead letter over an archive behind this file
 * (ISS-14763) included: the status the server actually answered with, when it
 * answered one.
 */
export function attemptFailureSyncReason(error: unknown): SyncReason {
  return error instanceof TranscriptSyncClientError
    ? transcriptFailureSyncReason(error)
    : SyncReason.TransportError;
}

/**
 * The `terminalSkipReason` a failure settle persists: the reason the cloud
 * RECORDED for a `skipped` answer (ISS-9884), and for an `uploaded` answer the
 * lane dead-letters because the archive stops short of the file (ISS-14763),
 * the reason it gave up for, since the cloud recorded none. `null` on every
 * arm that is not terminal.
 */
export function terminalReasonToPersist(
  outcome: TerminalSkipOutcome,
  behindArchive: boolean,
  laneWide: boolean
): TranscriptSkipReason | null {
  if (outcome.kind === "skipped") {
    return outcome.reason;
  }
  return behindArchive ? terminalSkipReasonForBound(laneWide) : null;
}

/**
 * ISS-14763: whether an `uploaded` answer names a prefix of this file rather
 * than all of it.
 *
 * When the cloud says which content its archive holds (its sha256) and this
 * attempt prepared a window, the two hashes decide alone: equal means the
 * cloud holds exactly this window, whatever this attempt's plan did; different
 * means it holds other content, which is behind whatever its offset.
 *
 * Otherwise, when the cloud says where its archive ends and this attempt
 * prepared a window, an archive ending before the window is behind (both are
 * offsets in the redacted archive object, the same comparison `caughtUp`
 * makes). One ending at or past it holds the window only if the cloud answered
 * this attempt's plan in any mode (`planAnswered`): a plan asking for bytes
 * made the cloud row uploading again and a `noop` matched this window's
 * sha256, while an unanswered plan leaves an older archive standing.
 *
 * Otherwise (no offset, no window, or no answered plan) the row's evidence
 * decides: it is behind when its verified cursor is past zero, when the plan
 * asked this attempt for bytes past the archive (`bytesRequested`, which a
 * failed attempt also persists as the cause), or when the row records a cause
 * that applies to this target.
 */
export function isUploadedBehindArchive(
  outcome: TerminalSkipOutcome,
  fp: TranscriptFingerprint,
  attemptComputeTargetId: string | null,
  attempt: TranscriptAttemptEvidence
): boolean {
  if (outcome.kind !== "uploaded") {
    return false;
  }
  if (outcome.rawSha256 !== undefined && attempt.windowSha256 !== undefined) {
    return outcome.rawSha256 !== attempt.windowSha256;
  }
  if (
    outcome.syncedByteOffset !== undefined &&
    attempt.planEndOffset !== undefined
  ) {
    if (outcome.syncedByteOffset < attempt.planEndOffset) {
      return true;
    }
    if (attempt.planAnswered) {
      return false;
    }
  }
  return (
    attempt.bytesRequested ||
    recordedCauseApplies(fp, attemptComputeTargetId) ||
    hasVerifiedArchivePrefix(fp, attemptComputeTargetId)
  );
}

/**
 * The cause a failure settle records when the archive is behind the file, or
 * when the cloud's plan asked this attempt for bytes (ISS-14763), so a later
 * attempt or a restart still knows it, with the target the attempt ran under.
 * A recorded `line_over_cap` keeps precedence: it names why the file cannot be
 * archived at all.
 */
export function archiveOwedCauseFor(
  recorded: string | null | undefined,
  behindArchive: boolean,
  bytesRequested: boolean,
  attemptComputeTargetId: string | null
): {
  archiveOwedCause?: TranscriptArchiveOwedCause;
  archiveOwedCauseComputeTargetId?: string | null;
} {
  if (recorded === TranscriptArchiveOwedCause.LineOverCap) {
    return {};
  }
  return behindArchive || bytesRequested
    ? {
        archiveOwedCause: TranscriptArchiveOwedCause.BehindVerifiedArchive,
        archiveOwedCauseComputeTargetId: attemptComputeTargetId,
      }
    : {};
}

/**
 * ISS-14763: what one drain attempt learned before it failed: whether the
 * cloud answered its plan, in any mode, and whether that plan asked it for
 * bytes, and the end and sha256 of the redacted window it prepared, when it
 * got that far.
 */
export type TranscriptAttemptEvidence = {
  bytesRequested: boolean;
  planAnswered: boolean;
  planEndOffset?: number;
  windowSha256?: string;
};

/**
 * ISS-4695 (Item 1): the outcome of a `client.skip` POST, threading the
 * server's authoritative terminal `status` back to the caller instead of
 * collapsing it to a bare "acknowledged" boolean.
 *
 * `markPermanentlySkipped` returns TWO distinct terminal statuses:
 *  - `Skipped`: the server recorded the terminal skip — the cloud agrees the
 *    file is permanently absent, so the caller may mark the local row `dead`.
 *  - `Uploaded`: a verified archive already exists, so the server refused to
 *    mask it with a late skip ("a good archive must never be masked by a late
 *    skip signal"). The cloud STILL HOLDS readable bytes; marking the local row
 *    `dead` here would project `failedPermanent` for a synced transcript. The
 *    caller settles the row readable, unless that archive is behind this file
 *    (ISS-14763); then it dead-letters with the cause.
 *
 * A version-skewed server could in principle answer with any other
 * {@link TranscriptUploadStatus} (`pending`/`uploading`/`failed`); those are
 * treated as NOT a permanent skip (see the call sites), so the row stays
 * retryable rather than being dead-lettered on an ambiguous signal.
 */
export type PermanentSkipEmitResult =
  | { acked: false }
  | {
      acked: true;
      status: TranscriptUploadStatus;
      /**
       * ISS-9884: the reason the server ACTUALLY recorded, read off the
       * response rather than echoed back from the request — the two differ
       * two ways. An older server that rejects a recoverable reason with a
       * 400 gets the executor's `SKEW_FALLBACK_SKIP_REASON` substitute
       * instead, and the server's own precedence rule
       * (`resolveSkipReasonPrecedence`) refuses to let a recoverable reason
       * overwrite a hard one already recorded on the row. The caller persists
       * THIS value, so the desktop's local column and the cloud's
       * `permanentFailureReason` describe the same terminal. Persisting the
       * requested reason would make the desktop render "Upload paused"
       * locally for a row the cloud settled `failedPermanent`, which is the
       * cross-surface divergence this field exists to prevent.
       *
       * `null` when the server acknowledged a terminal this build cannot
       * name: the response schema degrades an unrecognized label to `null`
       * (precedence PRESERVES a label written by a newer peer), and a server
       * predating the echo field sends nothing. Both are "the cloud settled
       * it, but not as anything this build ranks", and every read maps a null
       * reason to the conservative `failedPermanent` — which is exactly what
       * the cloud serves for an unrecognized label too. Substituting the
       * requested reason here would resurrect the divergence in the one case
       * the server explicitly told us it kept something else.
       */
      reason: TranscriptSkipReason | null;
      /**
       * ISS-14763: on an `uploaded` answer, where the cloud's verified archive
       * ends and its sha256. Absent from a server that predates them.
       */
      syncedByteOffset?: number;
      rawSha256?: string;
    };

/**
 * ISS-14763: whether the row's recorded cause speaks for this attempt's target.
 * A line over the cap is a fact about the file, so it applies under every
 * target. A `behind_verified_archive` cause applies only under the target it
 * was recorded under, or under any target when none was recorded.
 */
function recordedCauseApplies(
  fp: TranscriptFingerprint,
  attemptComputeTargetId: string | null
): boolean {
  if (fp.archiveOwedCause == null) {
    return false;
  }
  if (fp.archiveOwedCause === TranscriptArchiveOwedCause.LineOverCap) {
    return true;
  }
  const recordedUnder = fp.archiveOwedCauseComputeTargetId ?? null;
  return recordedUnder === null || recordedUnder === attemptComputeTargetId;
}

/**
 * ISS-14763: the facts an `uploaded` skip answer carries about the cloud's
 * archive, each copied only when the server sent it.
 */
export function uploadedArchiveFacts(answer: {
  syncedByteOffset?: number;
  rawSha256?: string;
}): { syncedByteOffset?: number; rawSha256?: string } {
  return {
    ...(answer.syncedByteOffset === undefined
      ? {}
      : { syncedByteOffset: answer.syncedByteOffset }),
    ...(answer.rawSha256 === undefined ? {} : { rawSha256: answer.rawSha256 }),
  };
}
