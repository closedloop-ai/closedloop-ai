import {
  type TranscriptSkipReason,
  toKnownTranscriptSkipReason,
} from "@repo/api/src/types/transcript-skip-reason-constants";
import {
  asTranscriptSyncStatus,
  emptyTranscriptStatusCounts,
  TranscriptSyncClass,
  TranscriptSyncStatus,
  type TranscriptSyncStatusCounts,
} from "../../shared/transcript-sync-status-contract.js";
import {
  isoAfter,
  TRANSCRIPT_LANE_STALL_RETRY_MS,
  TRANSCRIPT_MAIN_FILE_KEY,
  type TranscriptFingerprint,
  type TranscriptMainBlobState,
  transcriptCursorMatchesComputeTarget,
} from "../transcript-sync/transcript-sync-types.js";
import type { SignedInUserIdentity } from "../util/user-identity.js";
import type { Prisma } from "./generated/client.js";
import type { DesktopPrisma } from "./prisma-client.js";
import {
  createTranscriptLaneRecoveryDelegates,
  isAttributedEnvironmentPause,
  isOpenToComputeTarget,
  TERMINAL_SKIP_PAIR_SELECT,
  type TerminalSkipPair,
  type TranscriptSyncRecoveryStore,
  uploadScopeWhere,
} from "./transcript-lane-recovery-delegates.js";
import {
  observedFileIdentity,
  recordWithheldObservation,
  resolveObservationWithhold,
} from "./transcript-observe-gate.js";
import {
  interleaveBackfillReady,
  TRANSCRIPT_FINGERPRINT_SELECT,
  type TranscriptRow,
  toBigInt,
  toFingerprint,
} from "./transcript-sync-rows.js";
import {
  CLEARED_CLOUD_ACK,
  CLEARED_TERMINAL_SKIP_REASON,
  CLEARED_UPLOAD_LEASE,
  forcedSyncRevivableWhere,
  revivedRowData,
  scopeKeepingRevivedRowData,
  settleUpdateData,
  strandedCloudAckWhere,
  strandedCursorWhere,
  TRANSCRIPT_ROW_SELECT,
  type TranscriptDeadInput,
  type TranscriptFailureInput,
  type TranscriptSettle,
  type TranscriptUploadedInput,
  transcriptRowWhere,
} from "./transcript-sync-settle.js";

const NEWEST_FIRST_ORDER_BY: Prisma.TranscriptSyncStateOrderByWithRelationInput[] =
  [{ lastMtimeMs: "desc" }, { updatedAt: "asc" }];

export type TranscriptObserveInput = {
  externalSessionId: string;
  fileKey: string;
  sourceHarness: string;
  sourcePath: string;
  sourcePathHash: string;
  mtimeMs: number | null;
  size: number | null;
  syncClass: TranscriptSyncClass;
  currentComputeTargetId?: string | null;
  signedInIdentity?: SignedInUserIdentity | null;
  heldForAccount?: boolean;
  now: string;
};

export type TranscriptRowIdentity = {
  externalSessionId: string;
  fileKey: string;
};

export type TranscriptSyncStore = TranscriptSyncRecoveryStore & {
  get(
    externalSessionId: string,
    fileKey: string
  ): Promise<TranscriptFingerprint | null>;
  listRecent(limit: number): Promise<TranscriptFingerprint[]>;
  statusCounts(): Promise<TranscriptSyncStatusCounts>;
  listMainBlobStates(
    externalSessionIds: string[]
  ): Promise<TranscriptMainBlobState[]>;
  /**
   * Due `queued`/`failed` rows, live first. ISS-9884: scoped in the query to
   * rows open to `computeTargetId` ({@link uploadScopeWhere}), so a revived
   * pause is listed only to the target that answered it.
   */
  listReady(
    now: string,
    limit: number,
    computeTargetId: string | null
  ): Promise<TranscriptFingerprint[]>;
  observe(input: TranscriptObserveInput): Promise<TranscriptFingerprint>;
  markUploading(
    externalSessionId: string,
    fileKey: string,
    now: string,
    computeTargetId: string
  ): Promise<boolean>;
  markIdle(
    externalSessionId: string,
    fileKey: string,
    now: string
  ): Promise<void>;
  markCloudUploaded(
    externalSessionId: string,
    fileKey: string,
    now: string,
    computeTargetId: string | null
  ): Promise<void>;
  /**
   * Terminally skip a file (status `dead`, `reason` retained in `lastError`)
   * without a retry — used for the oversize cap. Unlike `recordFailure` this is
   * a deliberate, non-retryable skip, not a consecutive-failure dead-letter.
   * `planObservation` re-queues it only if the file later changes.
   *
   * ISS-9884: `terminalSkipReason` (a {@link TranscriptSkipReason}) lets the
   * local Sessions verdict tell an environmental give-up from a hard terminal.
   * On a `skipped` answer it is the reason the cloud acknowledged (`null` for
   * one this build cannot name; read as `failedPermanent`); on an `uploaded`
   * answer over a short archive (ISS-14763) the cloud recorded no skip and it
   * is the lane's own. `terminalSkipComputeTargetId` is the target that
   * answered, the only one the lane recovery may revive the row under.
   */
  markDead(input: TranscriptDeadInput): Promise<void>;
  recordUploaded(input: TranscriptUploadedInput): Promise<void>;
  recordFailure(input: TranscriptFailureInput): Promise<void>;
  recordBatchSettled(settles: TranscriptSettle[]): Promise<void>;
  requeueUnsettledBatch(
    identities: readonly TranscriptRowIdentity[],
    now: string
  ): Promise<number>;
  requeueExpiredUploadLeases(input: {
    now: string;
    leaseMs: number;
    claimableFrom: string;
  }): Promise<number>;
  requeueStrandedMissingBlobs(input: {
    now: string;
    computeTargetId: string | null;
  }): Promise<number>;
  requeueRevoked(
    externalSessionId: string,
    fileKey: string,
    now: string
  ): Promise<number>;
  redriveDeadLettered(input: {
    sourceHarness: string;
    lastErrorPrefix?: string;
    now: string;
  }): Promise<number>;
  /**
   * FEA-3489 (PRD-536): user-initiated force-archive of ONE oversized transcript.
   * Atomically flips the single row for `(externalSessionId, fileKey)` back to
   * `queued` and resets its failure/missing counters + backoff so the next
   * drain re-attempts it. Scoped to one identity AND to
   * `forcedSyncRevivableWhere` (one `updateMany`, atomic, no read-then-write):
   * a dead row with the whole-file size-cap prefix, or a `failed` row at offset
   * 0 with `line_over_cap` recorded on a file over the cap (ISS-14763). It
   * never revives an
   * unrelated dead-letter, nor a `source_gone` / line-cap terminal the bypass
   * cannot fix. Returns the number of rows revived (0 when the row is absent
   * or outside that scope; the caller reports `notFound`/`permanent`). The
   * size-cap bypass itself lives in the executor call, gated by this being a user
   * action — the row's revival alone does not waive the cap.
   */
  reviveForForcedSync(input: {
    externalSessionId: string;
    fileKey: string;
    now: string;
    /**
     * The caller's fresh stat found the file over the whole-file cap; widens
     * the `line_over_cap` arm past the row's last observed size.
     */
    fileOverCapNow?: boolean;
  }): Promise<number>;
};

type PlannedObservation = Pick<
  TranscriptFingerprint,
  | "status"
  | "syncClass"
  | "retryCount"
  | "missingSourceCount"
  | "nextAttemptAt"
  | "lastError"
> & {
  advanceObserved: boolean;
  terminalSkipUpdate: typeof CLEARED_TERMINAL_SKIP_REASON | typeof KEPT;
};

function planObservation(
  existing: TranscriptFingerprint | null,
  input: TranscriptObserveInput,
  pair: TerminalSkipPair | null
): PlannedObservation {
  const cursorNeedsRewrite =
    input.currentComputeTargetId != null &&
    existing?.syncedComputeTargetId != null &&
    !transcriptCursorMatchesComputeTarget(
      existing.syncedComputeTargetId,
      input.currentComputeTargetId
    );
  const observedMtimeMs =
    input.mtimeMs == null ? null : Math.trunc(input.mtimeMs);
  const fileChanged =
    !existing ||
    existing.lastMtimeMs !== observedMtimeMs ||
    existing.lastSize !== input.size ||
    existing.sourcePath !== input.sourcePath;
  const changed =
    fileChanged ||
    (cursorNeedsRewrite &&
      !isAttributedEnvironmentPause(existing?.status, pair));
  const owedUpload =
    existing?.status === TranscriptSyncStatus.Queued ||
    existing?.status === TranscriptSyncStatus.Failed;

  const needsSync =
    changed && existing?.status !== TranscriptSyncStatus.Uploading;
  const resetBackoff = needsSync;
  const syncClass: TranscriptSyncClass =
    input.syncClass === TranscriptSyncClass.Live
      ? TranscriptSyncClass.Live
      : (existing?.syncClass ?? TranscriptSyncClass.Backfill);

  return {
    status: needsSync
      ? TranscriptSyncStatus.Queued
      : (existing?.status ?? TranscriptSyncStatus.Idle),
    syncClass,
    retryCount: resetBackoff ? 0 : (existing?.retryCount ?? 0),
    missingSourceCount: resetBackoff ? 0 : (existing?.missingSourceCount ?? 0),
    nextAttemptAt: revivedNextAttemptAt(
      existing,
      resetBackoff,
      cursorNeedsRewrite
    ),
    lastError: resetBackoff ? null : (existing?.lastError ?? null),
    advanceObserved: needsSync,
    terminalSkipUpdate:
      needsSync && (fileChanged || !owedUpload)
        ? CLEARED_TERMINAL_SKIP_REASON
        : KEPT,
  };
}

export function createTranscriptSyncStore(
  prisma: Pick<DesktopPrisma, "client" | "write" | "read">
): TranscriptSyncStore {
  async function get(
    externalSessionId: string,
    fileKey: string
  ): Promise<TranscriptFingerprint | null> {
    const row = await prisma.client.transcriptSyncState.findUnique({
      where: { externalSessionId_fileKey: { externalSessionId, fileKey } },
      select: TRANSCRIPT_FINGERPRINT_SELECT,
    });
    return row ? toFingerprint(row) : null;
  }

  return {
    ...createTranscriptLaneRecoveryDelegates(prisma),
    get,
    listRecent(limit: number): Promise<TranscriptFingerprint[]> {
      return prisma.read(async (reader) => {
        const rows = await reader.transcriptSyncState.findMany({
          orderBy: NEWEST_FIRST_ORDER_BY,
          take: limit,
          select: TRANSCRIPT_FINGERPRINT_SELECT,
        });
        return rows.map((row) => toFingerprint(row));
      });
    },
    statusCounts(): Promise<TranscriptSyncStatusCounts> {
      return prisma.read(async (reader) => {
        const grouped = await reader.transcriptSyncState.groupBy({
          by: ["status"],
          _count: { _all: true },
        });
        const counts = emptyTranscriptStatusCounts();
        for (const group of grouped) {
          const status = asTranscriptSyncStatus(group.status);
          if (status) {
            counts[status] = group._count._all;
          }
        }
        return counts;
      });
    },
    async listMainBlobStates(
      externalSessionIds: string[]
    ): Promise<TranscriptMainBlobState[]> {
      if (externalSessionIds.length === 0) {
        return [];
      }
      const rows = await prisma.client.transcriptSyncState.findMany({
        where: {
          fileKey: TRANSCRIPT_MAIN_FILE_KEY,
          externalSessionId: { in: externalSessionIds },
        },
        select: {
          externalSessionId: true,
          status: true,
          syncedByteOffset: true,
          syncedComputeTargetId: true,
          cloudUploadedAt: true,
          cloudUploadedComputeTargetId: true,
          terminalSkipReason: true,
        },
      });
      return rows.map((row) => ({
        externalSessionId: row.externalSessionId,
        status: asTranscriptSyncStatus(row.status) ?? TranscriptSyncStatus.Idle,
        syncedByteOffset: Number(row.syncedByteOffset),
        syncedComputeTargetId: row.syncedComputeTargetId,
        cloudUploadedAt: row.cloudUploadedAt,
        cloudUploadedComputeTargetId: row.cloudUploadedComputeTargetId,
        terminalSkipReason: toKnownTranscriptSkipReason(row.terminalSkipReason),
      }));
    },
    listReady(
      now: string,
      limit: number,
      computeTargetId: string | null
    ): Promise<TranscriptFingerprint[]> {
      const readyWhere = {
        status: {
          in: [TranscriptSyncStatus.Queued, TranscriptSyncStatus.Failed],
        },
        OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: now } }],
        AND: [uploadScopeWhere(computeTargetId)],
      };
      return prisma.read(async (reader) => {
        const live = await reader.transcriptSyncState.findMany({
          where: { ...readyWhere, syncClass: TranscriptSyncClass.Live },
          orderBy: NEWEST_FIRST_ORDER_BY,
          take: limit,
          select: TRANSCRIPT_FINGERPRINT_SELECT,
        });
        const remaining = limit - live.length;
        let backfill: TranscriptRow[] = [];
        if (remaining > 0) {
          const [newest, oldest] = await Promise.all([
            reader.transcriptSyncState.findMany({
              where: { ...readyWhere, syncClass: TranscriptSyncClass.Backfill },
              orderBy: NEWEST_FIRST_ORDER_BY,
              take: remaining,
              select: TRANSCRIPT_FINGERPRINT_SELECT,
            }),
            reader.transcriptSyncState.findMany({
              where: { ...readyWhere, syncClass: TranscriptSyncClass.Backfill },
              orderBy: [{ lastMtimeMs: "asc" }, { updatedAt: "asc" }],
              take: remaining,
              select: TRANSCRIPT_FINGERPRINT_SELECT,
            }),
          ]);
          backfill = interleaveBackfillReady(newest, oldest, remaining);
        }
        return [...live, ...backfill].map((row) => toFingerprint(row));
      });
    },
    async observe(
      input: TranscriptObserveInput
    ): Promise<TranscriptFingerprint> {
      const mtime = toBigInt(input.mtimeMs);
      const size = toBigInt(input.size);
      const where = {
        externalSessionId_fileKey: {
          externalSessionId: input.externalSessionId,
          fileKey: input.fileKey,
        },
      };
      const row = await prisma.write(async (client) => {
        const existingRow = await client.transcriptSyncState.findUnique({
          where,
          select: {
            ...TRANSCRIPT_FINGERPRINT_SELECT,
            ...TERMINAL_SKIP_PAIR_SELECT,
          },
        });
        const existing = existingRow ? toFingerprint(existingRow) : null;
        const withhold = await resolveObservationWithhold(client, input);
        if (withhold !== null) {
          return recordWithheldObservation(client, {
            input,
            where,
            existingRow,
            existingStatus: existing?.status,
            withhold,
            identity: observedFileIdentity(input, mtime, size),
          });
        }
        const next = planObservation(existing, input, existingRow);
        return client.transcriptSyncState.upsert({
          where,
          create: {
            ...observedFileIdentity(input, mtime, size),
            status: next.status,
            syncClass: next.syncClass,
            retryCount: next.retryCount,
            missingSourceCount: next.missingSourceCount,
            nextAttemptAt: next.nextAttemptAt,
            lastError: next.lastError,
            createdAt: input.now,
            updatedAt: input.now,
          },
          update: {
            sourceHarness: input.sourceHarness,
            status: next.status,
            syncClass: next.syncClass,
            retryCount: next.retryCount,
            missingSourceCount: next.missingSourceCount,
            nextAttemptAt: next.nextAttemptAt,
            lastError: next.lastError,
            updatedAt: input.now,
            ...next.terminalSkipUpdate,
            ...(next.advanceObserved
              ? {
                  sourcePath: input.sourcePath,
                  sourcePathHash: input.sourcePathHash,
                  lastMtimeMs: mtime,
                  lastSize: size,
                  ...CLEARED_CLOUD_ACK,
                }
              : {}),
          },
        });
      });
      return toFingerprint(row);
    },
    markUploading(
      externalSessionId: string,
      fileKey: string,
      now: string,
      computeTargetId: string
    ): Promise<boolean> {
      const where = transcriptRowWhere(externalSessionId, fileKey);
      return prisma.write(async (client) => {
        const scope = await client.transcriptSyncState.findUnique({
          where,
          select: { terminalSkipComputeTargetId: true },
        });
        if (
          scope &&
          !isOpenToComputeTarget(
            scope.terminalSkipComputeTargetId,
            computeTargetId
          )
        ) {
          return false;
        }
        await client.transcriptSyncState.update({
          where,
          data: {
            status: TranscriptSyncStatus.Uploading,
            uploadingSince: now,
            updatedAt: now,
          },
          select: TRANSCRIPT_ROW_SELECT,
        });
        return true;
      });
    },
    async markDead(input: TranscriptDeadInput): Promise<void> {
      await prisma.write((client) =>
        client.transcriptSyncState.update({
          where: transcriptRowWhere(input.externalSessionId, input.fileKey),
          data: settleUpdateData({ ...input, kind: "dead" }),
          select: TRANSCRIPT_ROW_SELECT,
        })
      );
    },
    async markIdle(
      externalSessionId: string,
      fileKey: string,
      now: string
    ): Promise<void> {
      await prisma.write((client) =>
        client.transcriptSyncState.update({
          where: transcriptRowWhere(externalSessionId, fileKey),
          data: settleUpdateData({
            kind: "idle",
            externalSessionId,
            fileKey,
            now,
          }),
          select: TRANSCRIPT_ROW_SELECT,
        })
      );
    },
    async markCloudUploaded(
      externalSessionId: string,
      fileKey: string,
      now: string,
      computeTargetId: string | null
    ): Promise<void> {
      await prisma.write((client) =>
        client.transcriptSyncState.update({
          where: transcriptRowWhere(externalSessionId, fileKey),
          data: settleUpdateData({
            kind: "cloudUploaded",
            externalSessionId,
            fileKey,
            now,
            computeTargetId,
          }),
          select: TRANSCRIPT_ROW_SELECT,
        })
      );
    },
    async recordUploaded(input: TranscriptUploadedInput): Promise<void> {
      await prisma.write((client) =>
        client.transcriptSyncState.update({
          where: transcriptRowWhere(input.externalSessionId, input.fileKey),
          data: settleUpdateData({ kind: "uploaded", ...input }),
          select: TRANSCRIPT_ROW_SELECT,
        })
      );
    },
    async recordFailure(input: TranscriptFailureInput): Promise<void> {
      await prisma.write((client) =>
        client.transcriptSyncState.update({
          where: transcriptRowWhere(input.externalSessionId, input.fileKey),
          data: settleUpdateData({ kind: "failure", ...input }),
          select: TRANSCRIPT_ROW_SELECT,
        })
      );
    },
    async recordBatchSettled(settles: TranscriptSettle[]): Promise<void> {
      if (settles.length === 0) {
        return;
      }
      const updates = settles.map((settle) => ({
        externalSessionId: settle.externalSessionId,
        fileKey: settle.fileKey,
        data: settleUpdateData(settle),
      }));
      await prisma.write(async (client) => {
        for (const update of updates) {
          await client.transcriptSyncState.updateMany({
            where: {
              externalSessionId: update.externalSessionId,
              fileKey: update.fileKey,
            },
            data: update.data,
          });
        }
      });
    },
    async requeueUnsettledBatch(
      identities: readonly TranscriptRowIdentity[],
      now: string
    ): Promise<number> {
      if (identities.length === 0) {
        return 0;
      }
      const result = await prisma.write((client) =>
        client.transcriptSyncState.updateMany({
          where: {
            status: TranscriptSyncStatus.Uploading,
            OR: identities.map((identity) => ({
              externalSessionId: identity.externalSessionId,
              fileKey: identity.fileKey,
            })),
          },
          data: {
            status: TranscriptSyncStatus.Queued,
            updatedAt: now,
            ...CLEARED_UPLOAD_LEASE,
          },
        })
      );
      return result.count;
    },
    async requeueExpiredUploadLeases(input: {
      now: string;
      leaseMs: number;
      claimableFrom: string;
    }): Promise<number> {
      const expiredBefore = isoAfter(input.now, -input.leaseMs);
      const result = await prisma.write((client) =>
        client.transcriptSyncState.updateMany({
          where: {
            status: TranscriptSyncStatus.Uploading,
            OR: [
              { uploadingSince: null },
              { uploadingSince: { lte: expiredBefore } },
              { uploadingSince: { lt: input.claimableFrom } },
            ],
          },
          data: {
            status: TranscriptSyncStatus.Queued,
            updatedAt: input.now,
            ...CLEARED_UPLOAD_LEASE,
          },
        })
      );
      return result.count;
    },
    async requeueStrandedMissingBlobs(input: {
      now: string;
      computeTargetId: string | null;
    }): Promise<number> {
      const result = await prisma.write((client) =>
        client.transcriptSyncState.updateMany({
          where: {
            status: TranscriptSyncStatus.Idle,
            AND: [
              strandedCloudAckWhere(input.computeTargetId),
              strandedCursorWhere(input.computeTargetId),
            ],
          },
          data: revivedRowData(input.now),
        })
      );
      return result.count;
    },
    async requeueRevoked(
      externalSessionId: string,
      fileKey: string,
      now: string
    ): Promise<number> {
      const result = await prisma.write((client) =>
        client.transcriptSyncState.updateMany({
          where: { externalSessionId, fileKey },
          data: scopeKeepingRevivedRowData(now),
        })
      );
      return result.count;
    },
    async redriveDeadLettered(input: {
      sourceHarness: string;
      lastErrorPrefix?: string;
      now: string;
    }): Promise<number> {
      const result = await prisma.write((client) =>
        client.transcriptSyncState.updateMany({
          where: {
            status: TranscriptSyncStatus.Dead,
            sourceHarness: input.sourceHarness,
            ...(input.lastErrorPrefix
              ? { lastError: { startsWith: input.lastErrorPrefix } }
              : {}),
          },
          data: revivedRowData(input.now),
        })
      );
      return result.count;
    },
    async reviveForForcedSync(input: {
      externalSessionId: string;
      fileKey: string;
      now: string;
      fileOverCapNow?: boolean;
    }): Promise<number> {
      const result = await prisma.write((client) =>
        client.transcriptSyncState.updateMany({
          where: {
            externalSessionId: input.externalSessionId,
            fileKey: input.fileKey,
            // Any other row (queued, uploading, idle, or dead for a reason the
            // size-cap bypass cannot fix) is left to the normal lane (0).
            ...forcedSyncRevivableWhere(input.fileOverCapNow === true),
          },
          data: revivedRowData(input.now),
        })
      );
      return result.count;
    },
  };
}

function revivedNextAttemptAt(
  existing: TranscriptFingerprint | null,
  resetBackoff: boolean,
  cursorNeedsRewrite: boolean
): string | null {
  const pending = existing?.nextAttemptAt ?? null;
  if (!resetBackoff) {
    return pending;
  }
  if (cursorNeedsRewrite) {
    return null;
  }
  if (!(existing?.laneStalledSince && pending)) {
    return null;
  }
  const openingRungEndsMs =
    Date.parse(existing.laneStalledSince) + TRANSCRIPT_LANE_STALL_RETRY_MS;
  const pendingMs = Date.parse(pending);
  if (!(Number.isFinite(openingRungEndsMs) && Number.isFinite(pendingMs))) {
    return null;
  }
  return pendingMs > openingRungEndsMs ? pending : null;
}

const KEPT = {} as const;
