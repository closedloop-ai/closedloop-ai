import { type Prisma, type PrismaClient, withDb } from "@repo/database";
import { log } from "@repo/observability/log";
import { emitTelemetryMetric } from "@repo/observability/telemetry/metrics";
import { IndexKeyOrigin } from "@/lib/index-key-lookup";
import { SESSION_DELETE_BATCH_SIZE } from "./retention-service";
import { tryAcquireSessionAdvisoryLocks } from "./service/advisory-locks";
import { PendingChunkAckContract } from "./service/pending-chunk-ack-contract";
import { SessionSyncMetric } from "./service/session-sync-metrics";

export const PENDING_CHUNK_TTL_HOURS = 72;

const MS_PER_HOUR = 60 * 60 * 1000;

const PENDING_CHUNK_SWEEP_TIME_BUDGET_MS = 240_000;

const PENDING_CHUNK_COUNT_RESERVE_MS = 30_000;

function hasTimeForUnconfirmedAckCount(drainStartedAtMs: number): boolean {
  const elapsedMs = Date.now() - drainStartedAtMs;
  return (
    elapsedMs <=
    PENDING_CHUNK_SWEEP_TIME_BUDGET_MS - PENDING_CHUNK_COUNT_RESERVE_MS
  );
}

export function pendingChunkCutoff(now: Date, ttlHours: number): Date {
  return new Date(now.getTime() - ttlHours * MS_PER_HOUR);
}

type TxClient = Parameters<Parameters<typeof withDb.tx>[0]>[0];
type DbClient = TxClient | PrismaClient;

function agedChunkMarkerWhere(
  cutoff: Date,
  orgId: string | null
): Prisma.SessionDetailWhereInput {
  const aged: Prisma.SessionDetailWhereInput = {
    pendingChunkRevision: { not: null },
    lastSyncedAt: { lt: cutoff },
  };
  if (orgId) {
    aged.artifact = { is: { organizationId: orgId } };
  }
  return aged;
}

export function orphanedChunkMarkerWhere(
  cutoff: Date,
  orgId: string | null
): Prisma.SessionDetailWhereInput {
  return {
    ...agedChunkMarkerWhere(cutoff, orgId),
    pendingChunkAckContract: PendingChunkAckContract.RowLevel,
  };
}

export function unconfirmedAckMarkerWhere(
  cutoff: Date,
  orgId: string | null
): Prisma.SessionDetailWhereInput {
  return {
    ...agedChunkMarkerWhere(cutoff, orgId),
    OR: [
      { pendingChunkAckContract: null },
      {
        NOT: {
          pendingChunkAckContract: PendingChunkAckContract.RowLevel,
        },
      },
    ],
  };
}

export async function countUnconfirmedAckMarkers(
  db: DbClient,
  cutoff: Date,
  orgId: string | null
): Promise<number> {
  return await db.sessionDetail.count({
    where: unconfirmedAckMarkerWhere(cutoff, orgId),
  });
}

export type OrphanedChunkMarkerCandidate = {
  artifactId: string;
  externalSessionId: string;
};

export async function selectOrphanedChunkMarkerCandidates(
  db: DbClient,
  cutoff: Date,
  orgId: string | null
): Promise<OrphanedChunkMarkerCandidate[]> {
  return await db.sessionDetail.findMany({
    where: orphanedChunkMarkerWhere(cutoff, orgId),
    select: { artifactId: true, externalSessionId: true },
    take: SESSION_DELETE_BATCH_SIZE,
  });
}

export const PendingChunkClearOutcome = {
  Cleared: "cleared",
  Spared: "spared",
  Contended: "contended",
} as const;
export type PendingChunkClearOutcome =
  (typeof PendingChunkClearOutcome)[keyof typeof PendingChunkClearOutcome];

export async function clearOrphanedChunkMarker(
  tx: TxClient,
  candidate: OrphanedChunkMarkerCandidate,
  cutoff: Date,
  orgId: string | null
): Promise<PendingChunkClearOutcome> {
  const locked = await tryAcquireSessionAdvisoryLocks(
    tx,
    candidate.externalSessionId,
    IndexKeyOrigin.Stored
  );
  if (!locked) {
    return PendingChunkClearOutcome.Contended;
  }
  const result = await tx.sessionDetail.updateMany({
    where: {
      AND: [
        orphanedChunkMarkerWhere(cutoff, orgId),
        { artifactId: candidate.artifactId },
      ],
    },
    data: {
      pendingChunkRevision: null,
      pendingChunkTotal: null,
      pendingChunkReceived: null,
      pendingChunkAckContract: null,
    },
  });
  return result.count === 1
    ? PendingChunkClearOutcome.Cleared
    : PendingChunkClearOutcome.Spared;
}

export async function clearOrphanedChunkMarkersBatch(
  cutoff: Date,
  orgId: string | null,
  deadlineAtMs = Number.POSITIVE_INFINITY
): Promise<PendingChunkSweepBatchResult> {
  const candidates = await withDb((db) =>
    selectOrphanedChunkMarkerCandidates(db, cutoff, orgId)
  );
  let cleared = 0;
  let skippedByContention = 0;
  let processed = 0;
  for (const candidate of candidates) {
    if (Date.now() >= deadlineAtMs) {
      return {
        candidateCount: candidates.length,
        processed,
        cleared,
        skippedByContention,
        stoppedOnDeadline: true,
      };
    }
    const outcome = await withDb.tx((tx) =>
      clearOrphanedChunkMarker(tx, candidate, cutoff, orgId)
    );
    processed += 1;
    if (outcome === PendingChunkClearOutcome.Cleared) {
      cleared += 1;
    } else if (outcome === PendingChunkClearOutcome.Contended) {
      skippedByContention += 1;
    }
  }
  return {
    candidateCount: candidates.length,
    processed,
    cleared,
    skippedByContention,
    stoppedOnDeadline: false,
  };
}

export type PendingChunkSweepBatchResult = {
  candidateCount: number;
  processed: number;
  cleared: number;
  skippedByContention: number;
  stoppedOnDeadline: boolean;
};

export type PendingChunkSweepResult = {
  summary: string;
  cutoff: string;
  ttlHours: number;
  cleared: number;
  skippedUnconfirmedAck: number | null;
  exitCode: 0 | 1;
};

export const pendingChunkSweepService = {
  async runPendingChunkSweep(
    now: Date = new Date(),
    ttlHours: number = PENDING_CHUNK_TTL_HOURS,
    orgId: string | null = null
  ): Promise<PendingChunkSweepResult> {
    const cutoff = pendingChunkCutoff(now, ttlHours);
    const drainStartedAtMs = Date.now();
    let cleared = 0;
    let skippedByContention = 0;
    let skippedUnconfirmedAck: number | null = null;
    let incomplete = false;
    try {
      for (;;) {
        const batch = await clearOrphanedChunkMarkersBatch(
          cutoff,
          orgId,
          drainStartedAtMs + PENDING_CHUNK_SWEEP_TIME_BUDGET_MS
        );
        cleared += batch.cleared;
        skippedByContention += batch.skippedByContention;
        if (
          batch.stoppedOnDeadline ||
          Date.now() - drainStartedAtMs > PENDING_CHUNK_SWEEP_TIME_BUDGET_MS
        ) {
          incomplete = true;
          break;
        }
        if (batch.candidateCount < SESSION_DELETE_BATCH_SIZE) {
          break;
        }
        if (batch.processed === batch.skippedByContention) {
          break;
        }
      }
      if (skippedByContention > 0) {
        incomplete = true;
      }
      if (hasTimeForUnconfirmedAckCount(drainStartedAtMs)) {
        skippedUnconfirmedAck = await withDb((db) =>
          countUnconfirmedAckMarkers(db, cutoff, orgId)
        );
      }
      return buildSweepResult({
        summary: `Cleared ${cleared} orphaned pending-chunk marker(s) idle > ${ttlHours}h (cutoff ${cutoff.toISOString()})${declinedSuffix(skippedUnconfirmedAck)}${incompleteSuffix(incomplete)}`,
        cutoff,
        ttlHours,
        cleared,
        skippedByContention,
        skippedUnconfirmedAck,
        incomplete,
        exitCode: 0,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      log.error("[sweep-orphaned-chunk-markers] pending chunk sweep failed", {
        error: message,
        ttlHours,
        cutoff: cutoff.toISOString(),
        cleared,
      });
      return buildSweepResult({
        summary: `Pending chunk marker sweep failed after clearing ${cleared} marker(s): ${message}`,
        cutoff,
        ttlHours,
        cleared,
        skippedByContention,
        skippedUnconfirmedAck,
        incomplete: true,
        exitCode: 1,
      });
    }
  },
};

function buildSweepResult(result: {
  summary: string;
  cutoff: Date;
  ttlHours: number;
  cleared: number;
  skippedByContention: number;
  skippedUnconfirmedAck: number | null;
  incomplete: boolean;
  exitCode: 0 | 1;
}): PendingChunkSweepResult {
  emitTelemetryMetric({
    metric: SessionSyncMetric.OrphanedChunkMarkerCleared,
    count: result.cleared,
    skippedByContention: result.skippedByContention,
    incomplete: result.incomplete,
    exitCode: result.exitCode,
    ttlHours: result.ttlHours,
    cutoff: result.cutoff.toISOString(),
  });
  emitUnconfirmedAckCount(result);
  return {
    summary: result.summary,
    cutoff: result.cutoff.toISOString(),
    ttlHours: result.ttlHours,
    cleared: result.cleared,
    skippedUnconfirmedAck: result.skippedUnconfirmedAck,
    exitCode: result.exitCode,
  };
}

function emitUnconfirmedAckCount(result: {
  cutoff: Date;
  ttlHours: number;
  skippedUnconfirmedAck: number | null;
  exitCode: 0 | 1;
}): void {
  if (result.skippedUnconfirmedAck === null) {
    return;
  }
  emitTelemetryMetric({
    metric: SessionSyncMetric.OrphanedChunkMarkerSkippedUnconfirmedAck,
    count: result.skippedUnconfirmedAck,
    exitCode: result.exitCode,
    ttlHours: result.ttlHours,
    cutoff: result.cutoff.toISOString(),
  });
}

function incompleteSuffix(incomplete: boolean): string {
  return incomplete ? " — incomplete, the drain stopped before it ran out" : "";
}

function declinedSuffix(skippedUnconfirmedAck: number | null): string {
  if (skippedUnconfirmedAck === null || skippedUnconfirmedAck === 0) {
    return "";
  }
  return ` — declined ${skippedUnconfirmedAck} with an unconfirmed producer band`;
}
