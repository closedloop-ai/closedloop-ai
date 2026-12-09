import { TranscriptUploadStatus } from "@repo/api/src/types/desktop-transcripts";
import type { TranscriptSkipReason } from "@repo/api/src/types/transcript-skip-reason-constants";
import type { TranscriptSettle } from "../database/transcript-sync-settle.js";
import type { TranscriptArchiveOwedCause } from "./transcript-archive-owed.js";
import {
  isoAfter,
  type TranscriptFingerprint,
  transcriptRetryDelayMs,
} from "./transcript-sync-types.js";
import type { PermanentSkipEmitResult } from "./transcript-terminal-skip.js";

type SettleSink = (settle: TranscriptSettle) => Promise<void>;

type TerminalSkipSettleOutcomes = {
  /** `missingSourceCount` to persist on the unacknowledged/retryable path. */
  missingSourceCount: number;
  /** `lastError` to persist on the unacknowledged/retryable path. */
  unacknowledgedError: string;
  /** `reason` to persist when the row is dead-lettered. */
  deadReason: string;
  skippedCause?: TranscriptArchiveOwedCause;
};

type TerminalSkipSettler = {
  settleTerminalSkip: (
    settle: SettleSink,
    fp: TranscriptFingerprint,
    computeTargetId: string,
    reason: TranscriptSkipReason,
    outcomes: TerminalSkipSettleOutcomes
  ) => Promise<"skipped" | "uploaded" | "unacknowledged">;
};

export function createTerminalSkipSettler(deps: {
  /** The executor's non-throwing, ack-gated skip POST. */
  emitSkip: (
    fp: TranscriptFingerprint,
    computeTargetId: string,
    reason: TranscriptSkipReason
  ) => Promise<PermanentSkipEmitResult>;
  now: () => string;
}): TerminalSkipSettler {
  const { emitSkip, now } = deps;

  async function recordUnacknowledgedSkip(
    settle: SettleSink,
    fp: TranscriptFingerprint,
    missingSourceCount: number,
    lastError: string
  ): Promise<void> {
    // ISS-9884: explicitly NOT terminal. The skip was not acknowledged, so the
    // row stays on the ladder and has no terminal reason to name.
    const nowIso = now();
    const retryAttempt = fp.retryCount + 1;
    await settle({
      kind: "failure",
      externalSessionId: fp.externalSessionId,
      fileKey: fp.fileKey,
      retryCount: retryAttempt,
      missingSourceCount,
      dead: false,
      nextAttemptAt: isoAfter(nowIso, transcriptRetryDelayMs(retryAttempt)),
      lastError,
      // ISS-7097: not a lane-wide stall. This path already advances the normal
      // per-row ladder (the skip is retried on its own bound), so it keeps that
      // bound and clears any stall run rather than freezing the budget here.
      laneStalledSince: null,
      terminalSkipReason: null,
      terminalSkipComputeTargetId: null,
      now: nowIso,
    });
  }

  async function settleTerminalSkip(
    settle: SettleSink,
    fp: TranscriptFingerprint,
    computeTargetId: string,
    reason: TranscriptSkipReason,
    outcomes: TerminalSkipSettleOutcomes
  ): Promise<"skipped" | "uploaded" | "unacknowledged"> {
    const emit = await emitSkip(fp, computeTargetId, reason);
    if (!emit.acked) {
      await recordUnacknowledgedSkip(
        settle,
        fp,
        outcomes.missingSourceCount,
        outcomes.unacknowledgedError
      );
      return "unacknowledged";
    }
    if (emit.status === TranscriptUploadStatus.Skipped) {
      await settle({
        kind: "dead",
        externalSessionId: fp.externalSessionId,
        fileKey: fp.fileKey,
        reason: outcomes.deadReason,
        // ISS-9884: the reason the server RECORDED, not the one requested;
        // they differ when the version-skew fallback fired or the server's
        // precedence rule kept a hard reason already on the row, and the local
        // verdict must match what the cloud will serve.
        terminalSkipReason: emit.reason,
        // The target that classified this skip and whose cloud acknowledged it.
        terminalSkipComputeTargetId: computeTargetId,
        ...archiveOwedCauseOnSkip(outcomes),
        now: now(),
      });
      return "skipped";
    }
    if (emit.status === TranscriptUploadStatus.Uploaded) {
      // The cloud holds a verified archive; settle readable, not dead.
      //
      // ISS-4815: settle it DURABLY (`cloudUploaded`), not as a bare `idle`. A
      // missing-source row that gets this answer still has a zero local cursor,
      // which is precisely the shape `requeueStrandedMissingBlobs` re-arms, so
      // a bare `idle` was re-armed on every launch and replayed this whole
      // ladder + skip round-trip for a transcript the cloud already holds.
      await settle({
        kind: "cloudUploaded",
        externalSessionId: fp.externalSessionId,
        fileKey: fp.fileKey,
        now: now(),
        // Scope the ack to the target that gave it: it says nothing about what a
        // target the user switches to later holds, and the stranded recovery
        // must be able to re-arm this row for that new target.
        computeTargetId,
      });
      return "uploaded";
    }
    // Version-skew: an unexpected non-terminal status (`pending`/`uploading`/
    // `failed`). Not a permanent skip; stay retryable rather than dead-letter.
    await recordUnacknowledgedSkip(
      settle,
      fp,
      outcomes.missingSourceCount,
      outcomes.unacknowledgedError
    );
    return "unacknowledged";
  }

  return { settleTerminalSkip };
}

/** The cause a recorded skip's dead-letter writes, or none (cleared). */
function archiveOwedCauseOnSkip(outcomes: TerminalSkipSettleOutcomes): {
  archiveOwedCause?: TranscriptArchiveOwedCause;
} {
  const cause = outcomes.skippedCause;
  return cause === undefined ? {} : { archiveOwedCause: cause };
}
