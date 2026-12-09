/**
 * @file transcript-lane-recovery-delegates.ts
 * @description ISS-9884 (PLN-1986 §4 and §5): the transcript archive lane's
 * durable LANE-RECOVERY operations, as one delegate slice of
 * `TranscriptSyncStore` — the lane's give-up stamp (read and write) and the
 * revival of the rows that give-up paused. ISS-14763 adds the one-shot upgrade
 * re-arm of rows an earlier build left stuck behind their cloud archive.
 *
 * A slice beside the store rather than more methods inside it, for the reason
 * `sync-cursor-state-delegates.ts` gives for its own: `transcript-sync-store.ts`
 * is past 1,100 lines, and what the lane does to RECOVER is a different
 * responsibility from the per-file protocol ledger it keeps. Every method takes
 * and returns clone-safe values, so each is reachable as
 * `agentDatabase.transcriptSync.<name>` across the db-host boundary exactly like
 * the store's own methods.
 */

import { TranscriptSkipReason } from "@repo/api/src/types/transcript-skip-reason-constants";
import { TranscriptSyncStatus } from "../../shared/transcript-sync-status-contract.js";
import { TranscriptArchiveOwedCause } from "../transcript-sync/transcript-archive-owed.js";
import type { Prisma } from "./generated/client.js";
import type { DesktopPrisma } from "./prisma-client.js";
import { syncStateContractStamps } from "./sync-cursor-state.js";
import { sqliteRecordLaneGiveUp } from "./sync-lane-run-state.js";
import {
  revivedRowData,
  scopeKeepingRevivedRowData,
  TRANSCRIPT_ROW_SELECT,
} from "./transcript-sync-settle.js";
import type { TranscriptRowIdentity } from "./transcript-sync-store.js";

export type TranscriptLaneRecoveryStore = {
  loadLaneGiveUp(sourceKey: string): Promise<string | null>;
  recordLaneGiveUp(sourceKey: string, gaveUpAt: string | null): Promise<void>;
  /**
   * Return every row dead-lettered on `environment_unavailable` under
   * `computeTargetId` to `queued`, through the revived reset that keeps the
   * row's upload scope (`scopeKeepingRevivedRowData`): counters, backoff, last
   * error, stall run and the reason itself all cleared, and
   * `terminalSkipComputeTargetId` KEPT. Until the row is caught up or
   * re-terminates, that column is the one target it is owed to, which
   * `listReady` and `markUploading` enforce ({@link uploadScopeWhere}): a stale
   * drain pass or a mid-attempt target switch must not upload it elsewhere.
   *
   * That reason and nothing wider. `too_large` and `source_gone` are terminal
   * for the file; `retries_exhausted` is ISS-9002's door, not this one; and a
   * NULL reason is a row that died before migration 0090 recorded why, which is
   * no evidence the environment was the cause. One atomic `updateMany`, so a
   * concurrent drain cannot lost-update it — and a `dead` row is never in flight.
   * Returns the rows revived.
   *
   * That target and nothing wider. The drain uploads a revived row under the
   * target it runs under, and a pause is a statement about the cloud that
   * answered it (`terminalSkipComputeTargetId`), exactly as an `uploaded` ack
   * is (`strandedCloudAckWhere`). Unscoped, a transcript paused while another
   * account or compute target was active would upload to this one's cloud
   * (invariant 2). A row with no recorded target, paused before migration 0093,
   * is revived by no target: nothing says whose it is.
   *
   * A READ probes for such a row first, and the write happens only when one
   * exists. Every recovery door owes this call, and on a healthy install there is
   * nothing to revive: an unconditional write would put an empty,
   * checkpoint-eligible turn on the shared write queue at every launch and every
   * door (the cost ISS-4723 coalesced the drain's settles to avoid). A row that
   * dies between the probe and the write is the next door's.
   */
  reviveEnvironmentUnavailableDeadLetters(
    now: string,
    computeTargetId: string
  ): Promise<number>;
};

type TranscriptOwedArchiveRearmStore = {
  /**
   * ISS-14763: the one-shot upgrade re-arm. Re-queues, once, each row the
   * migration marked as left stuck behind its cloud archive by an earlier
   * build, scoped to the current compute target, and clears the mark in the
   * same atomic write: restart-safe, and a row that fails again ends on its own
   * bounded ladder instead of being re-queued every sweep. The recorded
   * `archiveOwedCause` stays until an upload catches up.
   */
  requeueOwedArchiveRearms(input: {
    now: string;
    computeTargetId: string;
  }): Promise<number>;
  /**
   * ISS-14763: one page of the owed rows `requeueOwedArchiveRearms` leaves
   * out, idle at offset 0 on the cloud's uploaded answer, in key order after
   * `after` (from the start when null). Only the source file tells a line over
   * the ceiling from an ISS-4815 missing source, so the sweep stats each one
   * and settles the page with `settleOffsetZeroRearms`.
   */
  listOffsetZeroRearmCandidates(
    computeTargetId: string,
    after: TranscriptRowIdentity | null
  ): Promise<OffsetZeroRearmCandidate[]>;
  /**
   * Re-queues the `present` rows (source file exists and is non-empty) and
   * clears the owed flag on the `absent` ones, which otherwise stay as they
   * were. Both are one write each, scoped like the re-arm, so a row settled
   * here never comes back in a later page.
   */
  settleOffsetZeroRearms(input: {
    now: string;
    computeTargetId: string;
    present: readonly TranscriptRowIdentity[];
    absent: readonly TranscriptRowIdentity[];
  }): Promise<{ requeued: number; cleared: number }>;
};

/** An offset-0 re-arm candidate and the source file that decides it. */
type OffsetZeroRearmCandidate = TranscriptRowIdentity & {
  sourcePath: string;
};

/** Every recovery operation `TranscriptSyncStore` carries. */
export type TranscriptSyncRecoveryStore = TranscriptLaneRecoveryStore &
  TranscriptOwedArchiveRearmStore;

export function createTranscriptLaneRecoveryDelegates(
  prisma: Pick<DesktopPrisma, "client" | "write">
): TranscriptSyncRecoveryStore {
  return {
    async loadLaneGiveUp(sourceKey) {
      const row = await prisma.client.syncState.findUnique({
        where: { sourceKey },
        select: { laneGaveUpAt: true },
      });
      return row?.laneGaveUpAt ?? null;
    },
    recordLaneGiveUp(sourceKey, gaveUpAt) {
      return sqliteRecordLaneGiveUp(
        prisma,
        sourceKey,
        gaveUpAt,
        syncStateContractStamps()
      );
    },
    async reviveEnvironmentUnavailableDeadLetters(now, computeTargetId) {
      const where = pausedOnEnvironmentWhere(computeTargetId);
      const paused = await prisma.client.transcriptSyncState.findFirst({
        where,
        select: TRANSCRIPT_ROW_SELECT,
      });
      if (!paused) {
        return 0;
      }
      const result = await prisma.write((client) =>
        client.transcriptSyncState.updateMany({
          where,
          data: scopeKeepingRevivedRowData(now),
        })
      );
      return result.count;
    },
    requeueOwedArchiveRearms(input) {
      return prisma.write(async (client) => {
        const lineCap = await client.transcriptSyncState.updateMany({
          where: legacyLineCapRearmWhere(input.computeTargetId),
          data: {
            ...scopeKeepingRevivedRowData(input.now),
            archiveRearmOwed: false,
          },
        });
        const existing = await client.transcriptSyncState.updateMany({
          where: {
            AND: [
              owedArchiveRearmWhere(input.computeTargetId),
              { NOT: OFFSET_ZERO_IDLE_WHERE },
            ],
          },
          data: { ...revivedRowData(input.now), archiveRearmOwed: false },
        });
        return lineCap.count + existing.count;
      });
    },
    listOffsetZeroRearmCandidates(computeTargetId, after) {
      return prisma.client.transcriptSyncState.findMany({
        where:
          after === null
            ? offsetZeroRearmWhere(computeTargetId)
            : {
                AND: [
                  offsetZeroRearmWhere(computeTargetId),
                  keysetAfter(after),
                ],
              },
        select: { externalSessionId: true, fileKey: true, sourcePath: true },
        orderBy: [{ externalSessionId: "asc" }, { fileKey: "asc" }],
        take: OFFSET_ZERO_REARM_PAGE,
      });
    },
    async settleOffsetZeroRearms(input) {
      const where = (keys: readonly TranscriptRowIdentity[]) => ({
        AND: [
          offsetZeroRearmWhere(input.computeTargetId),
          {
            OR: keys.map((key) => ({
              externalSessionId: key.externalSessionId,
              fileKey: key.fileKey,
            })),
          },
        ],
      });
      const requeued =
        input.present.length === 0
          ? 0
          : (
              await prisma.write((client) =>
                client.transcriptSyncState.updateMany({
                  where: where(input.present),
                  data: {
                    ...revivedRowData(input.now),
                    archiveRearmOwed: false,
                  },
                })
              )
            ).count;
      const cleared =
        input.absent.length === 0
          ? 0
          : (
              await prisma.write((client) =>
                client.transcriptSyncState.updateMany({
                  where: where(input.absent),
                  data: { archiveRearmOwed: false },
                })
              )
            ).count;
      return { requeued, cleared };
    },
  };
}

/**
 * ISS-14763: rows owed the one-shot upgrade re-arm (marked by migration
 * `20261126000520_iss14763_rearm_frozen_archives`) whose stuck state belongs
 * to the current compute target. A row a different target's cloud answered for
 * stays owed until that target is current again or a settle spends the flag
 * (`CLEARED_ARCHIVE_REARM` in `transcript-sync-settle.ts`); an unattributed one re-arms
 * under whichever target is current, erring toward re-arming the same way
 * `strandedCloudAckWhere` does.
 */
function owedArchiveRearmWhere(
  computeTargetId: string
): Prisma.TranscriptSyncStateWhereInput {
  return {
    archiveRearmOwed: true,
    OR: [
      {
        status: TranscriptSyncStatus.Dead,
        terminalSkipComputeTargetId: computeTargetId,
      },
      { status: TranscriptSyncStatus.Dead, terminalSkipComputeTargetId: null },
      {
        status: TranscriptSyncStatus.Idle,
        cloudUploadedComputeTargetId: computeTargetId,
      },
      { status: TranscriptSyncStatus.Idle, cloudUploadedComputeTargetId: null },
    ],
  };
}

function legacyLineCapRearmWhere(
  computeTargetId: string
): Prisma.TranscriptSyncStateWhereInput {
  return {
    status: TranscriptSyncStatus.Dead,
    lastError: {
      startsWith:
        "skipped: redacted transcript line exceeds maximum byte length",
    },
    OR: [
      { archiveOwedCause: null },
      { archiveOwedCause: TranscriptArchiveOwedCause.LineOverCap },
    ],
    AND: [
      {
        OR: [
          { terminalSkipComputeTargetId: computeTargetId },
          { terminalSkipComputeTargetId: null },
        ],
      },
    ],
  };
}

/**
 * Idle at offset 0: the shape clause 3 of migration
 * `20261126000520_iss14763_rearm_frozen_archives` flags.
 */
const OFFSET_ZERO_IDLE_WHERE = {
  status: TranscriptSyncStatus.Idle,
  syncedByteOffset: 0,
} as const satisfies Prisma.TranscriptSyncStateWhereInput;

/** Owed rows of that shape, under {@link owedArchiveRearmWhere}'s scope. */
function offsetZeroRearmWhere(
  computeTargetId: string
): Prisma.TranscriptSyncStateWhereInput {
  return {
    AND: [owedArchiveRearmWhere(computeTargetId), OFFSET_ZERO_IDLE_WHERE],
  };
}

/**
 * A row the lane give-up paused for `computeTargetId`: `dead` on
 * `environment_unavailable` under that target, whose cloud answered the
 * terminal skip (`skipped`, or `uploaded` behind this file, ISS-14763).
 */
function pausedOnEnvironmentWhere(
  computeTargetId: string
): Prisma.TranscriptSyncStateWhereInput {
  return {
    status: TranscriptSyncStatus.Dead,
    terminalSkipReason: TranscriptSkipReason.EnvironmentUnavailable,
    terminalSkipComputeTargetId: computeTargetId,
  };
}

export function uploadScopeWhere(
  computeTargetId: string | null
): Prisma.TranscriptSyncStateWhereInput {
  if (computeTargetId === null) {
    return { terminalSkipComputeTargetId: null };
  }
  return {
    OR: [
      { terminalSkipComputeTargetId: null },
      { terminalSkipComputeTargetId: computeTargetId },
    ],
  };
}

export function isOpenToComputeTarget(
  recordedComputeTargetId: string | null,
  computeTargetId: string
): boolean {
  return (
    recordedComputeTargetId === null ||
    recordedComputeTargetId === computeTargetId
  );
}

export type TerminalSkipPair = {
  terminalSkipReason: string | null;
  terminalSkipComputeTargetId: string | null;
};

export const TERMINAL_SKIP_PAIR_SELECT = {
  terminalSkipReason: true,
  terminalSkipComputeTargetId: true,
} as const satisfies Record<keyof TerminalSkipPair, true>;

export function isAttributedEnvironmentPause(
  status: string | undefined,
  pair: TerminalSkipPair | null
): boolean {
  return (
    status === TranscriptSyncStatus.Dead &&
    pair?.terminalSkipReason === TranscriptSkipReason.EnvironmentUnavailable &&
    pair.terminalSkipComputeTargetId != null
  );
}
/** Rows per offset-0 candidate page: one stat each, then two bounded writes. */
const OFFSET_ZERO_REARM_PAGE = 50;

/** Rows after `after` in (externalSessionId, fileKey) order. */
function keysetAfter(
  after: TranscriptRowIdentity
): Prisma.TranscriptSyncStateWhereInput {
  return {
    OR: [
      { externalSessionId: { gt: after.externalSessionId } },
      {
        externalSessionId: after.externalSessionId,
        fileKey: { gt: after.fileKey },
      },
    ],
  };
}
