import type { TranscriptSkipReason } from "@repo/api/src/types/transcript-skip-reason-constants";
import { TranscriptSyncStatus } from "../../shared/transcript-sync-status-contract.js";
import { TranscriptArchiveOwedCause } from "../transcript-sync/transcript-archive-owed.js";
import {
  redactedArchiveCursorTargetId,
  TRANSCRIPT_OVERSIZED_DEAD_LETTER_PREFIX,
  TRANSCRIPT_SYNC_MAX_FILE_BYTES,
} from "../transcript-sync/transcript-sync-types.js";
import type { Prisma } from "./generated/client.js";

export type TranscriptUploadedInput = {
  externalSessionId: string;
  fileKey: string;
  syncedByteOffset: number;
  syncedSha256: string | null;
  storedEtag: string | null;
  syncedComputeTargetId: string | null;
  caughtUp: boolean;
  now: string;
};

export type TranscriptFailureInput = {
  externalSessionId: string;
  fileKey: string;
  retryCount: number;
  missingSourceCount: number;
  dead: boolean;
  nextAttemptAt: string | null;
  lastError: string;
  laneStalledSince: string | null;
  /**
   * The {@link TranscriptSkipReason} of this row's terminal skip when `dead`
   * is true; `null` otherwise, and ignored when it is. Two arms write it:
   *  - ISS-9884, a `skipped` answer: the reason the server reported
   *    PERSISTING, not the one requested (the two differ when the version-skew
   *    fallback fired or the server's precedence rule kept a hard reason
   *    already on the row), so the local column and the cloud's
   *    `permanentFailureReason` describe the same terminal. `null` when the
   *    cloud settled it as a label this build cannot name.
   *  - ISS-14763, an `uploaded` answer over an archive that stops short of the
   *    file: the cloud recorded no skip, so this is the lane's own reason for
   *    giving up, not anything the cloud persisted.
   */
  terminalSkipReason: TranscriptSkipReason | null;
  /**
   * The compute target that answered this terminal skip when `dead` is true;
   * `null` otherwise, and ignored when it is. On a `skipped` answer it is the
   * target whose cloud acknowledged the skip (ISS-9884); on an `uploaded`
   * answer over a short archive it is the target that answered, which
   * recorded no skip (ISS-14763). The lane recovery revives an
   * `environment_unavailable` row only under this target, so a pause one
   * identity recorded is never uploaded under another.
   */
  terminalSkipComputeTargetId: string | null;
  /**
   * ISS-14763: why the cloud archive is behind this file, when this failure
   * shows it: a line over the redaction ceiling, an attempt the cloud's plan
   * asked for bytes, or an `uploaded` skip answer that reads behind. Omitted
   * leaves the recorded cause as it is.
   */
  archiveOwedCause?: TranscriptArchiveOwedCause;
  /** ISS-14763: the compute target `archiveOwedCause` is recorded under. */
  archiveOwedCauseComputeTargetId?: string | null;
  now: string;
};

export type TranscriptSettle =
  | ({ kind: "uploaded" } & TranscriptUploadedInput)
  | ({ kind: "failure" } & TranscriptFailureInput)
  | { kind: "idle"; externalSessionId: string; fileKey: string; now: string }
  | {
      kind: "cloudUploaded";
      externalSessionId: string;
      fileKey: string;
      now: string;
      computeTargetId: string | null;
    }
  | ({ kind: "dead" } & TranscriptDeadInput);

export const CLEARED_CLOUD_ACK = {
  cloudUploadedAt: null,
  cloudUploadedComputeTargetId: null,
} as const;

export const CLEARED_UPLOAD_LEASE = {
  uploadingSince: null,
} as const;

export const CLEARED_LANE_STALL = {
  laneStalledSince: null,
} as const;

/**
 * ISS-9884: forget WHY this row last died. Spread by every settle that is NOT
 * itself a terminal — an uploaded/idle/acknowledged row is demonstrably not
 * dead, so a reason surviving into it would let the desktop-local verdict read
 * a give-up off a row that has since recovered. `failure` decides for itself
 * (its dead arm stamps one), and `dead` is the one settle that writes one.
 *
 * The reason and the target whose cloud answered it are one fact, cleared as
 * a pair for the reason {@link CLEARED_CLOUD_ACK} clears its own: a surviving
 * target would scope a revival to a terminal the row no longer has. The one
 * exception is a REVIVED pause still owed its upload: the revival keeps the
 * target as the row's upload scope, and the states between that revival and the
 * row's next idle or terminal settle (a retryable failure, a partial window, a
 * revoked attempt) keep it too — see {@link scopeKeepingRevivedRowData}.
 */
export const CLEARED_TERMINAL_SKIP_REASON = {
  terminalSkipReason: null,
  terminalSkipComputeTargetId: null,
} as const;

/**
 * ISS-14763: the owed cause and the compute target it was recorded under are
 * one fact, cleared and written as a pair.
 */
const CLEARED_ARCHIVE_OWED_CAUSE = {
  archiveOwedCause: null,
  archiveOwedCauseComputeTargetId: null,
} as const;

/**
 * The canonical `data` payload for reviving a row back to `queued`, shared by
 * `redriveDeadLettered` (FEA-3932), which revives `dead` rows, and
 * `reviveForForcedSync` (FEA-3489), which revives the rows
 * `forcedSyncRevivableWhere` matches (a whole-file-cap dead row, or a `failed`
 * `line_over_cap` row over the cap, ISS-14763). Both mutations mean the same thing by "revived" (clear the failure
 * counters + backoff + last error and re-queue), so keeping the literal in one
 * place stops the two call sites from drifting if what "revived" means ever
 * changes (e.g. an added counter). Typed as the Prisma update input so a schema
 * rename fails typecheck at this single site.
 */
export function revivedRowData(
  now: string
): Prisma.TranscriptSyncStateUpdateManyMutationInput {
  return {
    ...scopeKeepingRevivedRowData(now),
    // died of nor the target that answered it may survive into the state it
    ...CLEARED_TERMINAL_SKIP_REASON,
  };
}

export function transcriptRowWhere(
  externalSessionId: string,
  fileKey: string
): Prisma.TranscriptSyncStateWhereUniqueInput {
  return { externalSessionId_fileKey: { externalSessionId, fileKey } };
}

export function settleUpdateData(
  settle: TranscriptSettle
): Prisma.TranscriptSyncStateUpdateInput {
  switch (settle.kind) {
    case "uploaded":
      return {
        status: settle.caughtUp
          ? TranscriptSyncStatus.Idle
          : TranscriptSyncStatus.Queued,
        syncedByteOffset: BigInt(Math.trunc(settle.syncedByteOffset)),
        syncedSha256: settle.syncedSha256,
        storedEtag: settle.storedEtag,
        syncedComputeTargetId: settle.syncedComputeTargetId,
        retryCount: 0,
        missingSourceCount: 0,
        nextAttemptAt: null,
        lastError: null,
        updatedAt: settle.now,
        ...CLEARED_CLOUD_ACK,
        ...CLEARED_UPLOAD_LEASE,
        ...CLEARED_LANE_STALL,
        // ISS-14763: a caught-up archive owes nothing, so the one-shot upgrade
        // re-arm is spent too; a partial window still owes both.
        ...(settle.caughtUp
          ? { ...CLEARED_ARCHIVE_OWED_CAUSE, ...CLEARED_ARCHIVE_REARM }
          : {}),
        ...(settle.caughtUp
          ? CLEARED_TERMINAL_SKIP_REASON
          : { terminalSkipReason: null }),
      };
    case "idle":
      return {
        status: TranscriptSyncStatus.Idle,
        missingSourceCount: 0,
        updatedAt: settle.now,
        ...CLEARED_ARCHIVE_OWED_CAUSE,
        ...CLEARED_ARCHIVE_REARM,
        ...CLEARED_CLOUD_ACK,
        ...CLEARED_UPLOAD_LEASE,
        ...CLEARED_LANE_STALL,
        ...CLEARED_TERMINAL_SKIP_REASON,
      };
    case "cloudUploaded":
      return {
        status: TranscriptSyncStatus.Idle,
        missingSourceCount: 0,
        nextAttemptAt: null,
        retryCount: 0,
        lastError: null,
        updatedAt: settle.now,
        cloudUploadedAt: settle.now,
        cloudUploadedComputeTargetId: settle.computeTargetId,
        // ISS-14763: only a row that owes nothing settles here.
        ...CLEARED_ARCHIVE_OWED_CAUSE,
        ...CLEARED_ARCHIVE_REARM,
        ...CLEARED_UPLOAD_LEASE,
        ...CLEARED_LANE_STALL,
        ...CLEARED_TERMINAL_SKIP_REASON,
      };
    case "dead":
      return {
        status: TranscriptSyncStatus.Dead,
        nextAttemptAt: null,
        lastError: settle.reason,
        terminalSkipReason: settle.terminalSkipReason,
        terminalSkipComputeTargetId: settle.terminalSkipComputeTargetId,
        ...archiveOwedCauseData(settle),
        // ISS-14763: the upgrade re-arm was owed to the frozen state; a fresh
        // terminal replaces it, and only a file change revives it from here.
        ...CLEARED_ARCHIVE_REARM,
        missingSourceCount: 0,
        updatedAt: settle.now,
        ...CLEARED_CLOUD_ACK,
        ...CLEARED_UPLOAD_LEASE,
        ...CLEARED_LANE_STALL,
      };
    case "failure":
      return {
        status: settle.dead
          ? TranscriptSyncStatus.Dead
          : TranscriptSyncStatus.Failed,
        retryCount: settle.retryCount,
        missingSourceCount: settle.missingSourceCount,
        nextAttemptAt: settle.nextAttemptAt,
        lastError: settle.lastError,
        terminalSkipReason: settle.dead ? settle.terminalSkipReason : null,
        ...(settle.dead
          ? {
              terminalSkipComputeTargetId: settle.terminalSkipComputeTargetId,
              // ISS-14763: as `dead` does.
              ...CLEARED_ARCHIVE_REARM,
            }
          : {}),
        updatedAt: settle.now,
        ...CLEARED_CLOUD_ACK,
        ...CLEARED_UPLOAD_LEASE,
        laneStalledSince: settle.dead ? null : settle.laneStalledSince,
        ...(settle.archiveOwedCause === undefined
          ? {}
          : archiveOwedCauseData(settle)),
      };
    default: {
      const exhaustive: never = settle;
      return exhaustive;
    }
  }
}

export function strandedCursorWhere(
  computeTargetId: string | null
): Prisma.TranscriptSyncStateWhereInput {
  if (computeTargetId === null) {
    return { syncedByteOffset: 0n };
  }
  const currentCursor = redactedArchiveCursorTargetId(computeTargetId);
  return {
    OR: [
      { syncedByteOffset: 0n },
      { syncedComputeTargetId: null },
      { syncedComputeTargetId: { not: currentCursor } },
    ],
  };
}

export function strandedCloudAckWhere(
  computeTargetId: string | null
): Prisma.TranscriptSyncStateWhereInput {
  if (computeTargetId === null) {
    return { cloudUploadedAt: null };
  }
  return {
    OR: [
      { cloudUploadedAt: null },
      { cloudUploadedComputeTargetId: null },
      { cloudUploadedComputeTargetId: { not: computeTargetId } },
    ],
  };
}

export const TRANSCRIPT_ROW_SELECT = {
  externalSessionId: true,
  fileKey: true,
} as const;

export type TranscriptDeadInput = {
  externalSessionId: string;
  fileKey: string;
  reason: string;
  /**
   * The {@link TranscriptSkipReason} of this terminal, persisted so the
   * desktop-local verdict can tell an environmental give-up from a hard
   * terminal. On a `skipped` answer it is the reason the cloud acknowledged
   * (ISS-9884), and `null` when the cloud acknowledged a terminal this build
   * cannot name, which every read maps to the conservative `failedPermanent`,
   * the same verdict the cloud derives from an unrecognized label. On an
   * `uploaded` answer over an archive that stops short of the file
   * (ISS-14763) the cloud recorded no skip, and it is the lane's own reason.
   */
  terminalSkipReason: TranscriptSkipReason | null;
  /**
   * The compute target that answered this terminal: the one whose cloud
   * acknowledged the skip (ISS-9884), or, on an `uploaded` answer over a short
   * archive, the one that answered and recorded no skip (ISS-14763). It is the
   * scope the lane recovery's revival matches on. `null` when unknown, which no
   * revival matches.
   */
  terminalSkipComputeTargetId: string | null;
  /**
   * ISS-14763: why the cloud archive is behind this file, when that is why it
   * died. Omitted on every other terminal, which clears any earlier cause.
   */
  archiveOwedCause?: TranscriptArchiveOwedCause;
  /** ISS-14763: the compute target `archiveOwedCause` is recorded under. */
  archiveOwedCauseComputeTargetId?: string | null;
  now: string;
};

/**
 * ISS-9884: {@link revivedRowData} WITHOUT clearing
 * `terminalSkipComputeTargetId`, for the two re-queues whose row may be a revived
 * `environment_unavailable` pause: the lane recovery's own revival, and a revoked
 * attempt. Such a row is owed its upload only under the target whose cloud
 * answered the pause, and that column is the only record of which target
 * that is, so clearing it would hand the transcript to whichever target drains
 * next.
 */
export function scopeKeepingRevivedRowData(
  now: string
): Prisma.TranscriptSyncStateUpdateManyMutationInput {
  return {
    status: TranscriptSyncStatus.Queued,
    retryCount: 0,
    missingSourceCount: 0,
    nextAttemptAt: null,
    lastError: null,
    updatedAt: now,
    terminalSkipReason: null,
    ...CLEARED_CLOUD_ACK,
    ...CLEARED_UPLOAD_LEASE,
    ...CLEARED_LANE_STALL,
  };
}

/** ISS-14763: a settle's owed cause written with its target, or both cleared. */
function archiveOwedCauseData(settle: {
  archiveOwedCause?: TranscriptArchiveOwedCause;
  archiveOwedCauseComputeTargetId?: string | null;
}): {
  archiveOwedCause: TranscriptArchiveOwedCause | null;
  archiveOwedCauseComputeTargetId: string | null;
} {
  if (settle.archiveOwedCause === undefined) {
    return CLEARED_ARCHIVE_OWED_CAUSE;
  }
  return {
    archiveOwedCause: settle.archiveOwedCause,
    archiveOwedCauseComputeTargetId:
      settle.archiveOwedCauseComputeTargetId ?? null,
  };
}

/**
 * The rows a user's force-archive (FEA-3489) revives: a `dead` row whose
 * `lastError` carries the whole-file-cap prefix, and a `failed` row at offset 0
 * with `line_over_cap` recorded on a file over the whole-file cap (ISS-14763):
 * its last observed size, or `fileOverCapNow`, the caller's fresh stat. A force
 * attempt that meets a redacted line over the per-line limit leaves its row in
 * the second state, and a later click must reach it. The stored size alone is
 * not enough: observe writes it, and a file that crossed the cap after its last
 * observation is capped by the executor's fresh stat while the row still holds
 * the older size. Other dead-letters (`source_gone`, a line-cap skip at the end
 * of the automatic ladder) stay out: the bypass cannot fix them.
 */
export function forcedSyncRevivableWhere(
  fileOverCapNow = false
): Prisma.TranscriptSyncStateWhereInput {
  return {
    OR: [
      {
        status: TranscriptSyncStatus.Dead,
        lastError: { startsWith: TRANSCRIPT_OVERSIZED_DEAD_LETTER_PREFIX },
      },
      {
        status: TranscriptSyncStatus.Failed,
        archiveOwedCause: TranscriptArchiveOwedCause.LineOverCap,
        syncedByteOffset: 0n,
        ...(fileOverCapNow
          ? {}
          : { lastSize: { gt: BigInt(TRANSCRIPT_SYNC_MAX_FILE_BYTES) } }),
      },
    ],
  };
}

/**
 * ISS-14763: spends the one-shot upgrade re-arm (migration
 * `20261126000520_iss14763_rearm_frozen_archives`). A settle that leaves the
 * row caught up, or at a fresh terminal, ends the frozen state the flag was
 * owed to, so the sweep must not re-queue or revive it on the flag later.
 */
const CLEARED_ARCHIVE_REARM = { archiveRearmOwed: false } as const;
