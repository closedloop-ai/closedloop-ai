import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { type TransactionClient, withDb } from "@repo/database";
import { log } from "@repo/observability/log";
import { captureSystemSessionStatusChange } from "@/lib/artifact-activity-recording";
import { getPrismaRawQuerySqlState } from "@/lib/db-utils";
import { IndexKeyOrigin } from "@/lib/index-key-lookup";
import { acquireSessionAdvisoryLocks } from "./service/advisory-locks";
import { resolvePositiveEnvNumber } from "./service/env-config";

const LOCK_TIMEOUT_MESSAGE_RE = /lock timeout/i;

async function runStaleSessionSweep(): Promise<StaleSessionSweepResult> {
  const cutoff = new Date(Date.now() - getStaleSessionAgeHours() * MS_PER_HOUR);
  const candidates = await withDb((db) =>
    db.sessionDetail.findMany({
      where: {
        artifact: {
          is: {
            status: { in: REAPABLE_SESSION_STATUSES },
          },
        },
        lastActivityAt: { lt: cutoff },
      },
      select: {
        artifactId: true,
        externalSessionId: true,
        lastActivityAt: true,
      },
      take: STALE_SESSION_BATCH_SIZE,
    })
  );

  let reaped = 0;
  let skippedByRecheck = 0;
  let skippedByContention = 0;
  let failed = 0;
  let deferred = 0;
  const sweepStart = Date.now();

  for (const candidate of candidates) {
    if (Date.now() - sweepStart > SWEEP_TIME_BUDGET_MS) {
      deferred =
        candidates.length -
        reaped -
        skippedByRecheck -
        skippedByContention -
        failed;
      break;
    }

    try {
      const didReap = await withDb.tx(
        (tx) => reapCandidate(tx, candidate, cutoff),
        { timeout: STALE_SESSION_TRANSACTION_TIMEOUT_MS }
      );
      if (didReap) {
        reaped += 1;
      } else {
        skippedByRecheck += 1;
      }
    } catch (error) {
      if (isLockTimeoutError(error)) {
        skippedByContention += 1;
      } else {
        failed += 1;
        log.error("[stale-session-reaper] reap failed", {
          artifactId: candidate.artifactId,
          error,
        });
      }
    }
  }

  const hasMore =
    candidates.length === STALE_SESSION_BATCH_SIZE || deferred > 0;

  return {
    scanned: candidates.length,
    reaped,
    skippedByRecheck,
    skippedByContention,
    failed,
    deferred,
    hasMore,
  };
}

function getStaleSessionAgeHours(): number {
  return resolvePositiveEnvNumber(
    "STALE_SESSION_AGE_HOURS",
    FALLBACK_STALE_SESSION_AGE_HOURS
  );
}

async function reapCandidate(
  tx: TransactionClient,
  candidate: StaleSessionCandidate,
  cutoff: Date
): Promise<boolean> {
  await tx.$executeRaw`SET LOCAL lock_timeout = '5s'`;
  await acquireSessionAdvisoryLocks(
    tx,
    candidate.externalSessionId,
    IndexKeyOrigin.Stored
  );

  const current = await tx.sessionDetail.findUnique({
    where: { artifactId: candidate.artifactId },
    select: {
      lastActivityAt: true,
      endsWithError: true,
      artifact: {
        select: {
          status: true,
          organizationId: true,
        },
      },
    },
  });

  if (
    current === null ||
    !isReapableStatus(current.artifact.status) ||
    !isStale(current, cutoff)
  ) {
    return false;
  }

  const reapedStatus = current.endsWithError
    ? SESSION_STATUS.ERROR
    : SESSION_STATUS.INACTIVE;
  const updated = await tx.artifact.updateMany({
    where: {
      id: candidate.artifactId,
      status: { in: REAPABLE_SESSION_STATUSES },
    },
    data: {
      status: reapedStatus,
    },
  });
  if (updated.count !== 1) {
    return false;
  }

  await tx.sessionDetail.update({
    where: { artifactId: candidate.artifactId },
    data: {
      sessionEndedAt: current.lastActivityAt,
      awaitingInputSince: null,
    },
    select: { artifactId: true },
  });
  await captureSystemSessionStatusChange({
    tx,
    organizationId: current.artifact.organizationId,
    artifactId: candidate.artifactId,
    before: current.artifact.status,
    after: reapedStatus,
  });
  return true;
}

function isReapableStatus(status: string): boolean {
  return (REAPABLE_SESSION_STATUSES as readonly string[]).includes(status);
}

function isStale(
  session: Pick<StaleSessionCandidate, "lastActivityAt">,
  cutoff: Date
): boolean {
  return session.lastActivityAt < cutoff;
}

export const FALLBACK_STALE_SESSION_AGE_HOURS = 24;

const MS_PER_HOUR = 60 * 60 * 1000;
const STALE_SESSION_BATCH_SIZE = 500;
const STALE_SESSION_TRANSACTION_TIMEOUT_MS = 30_000;
const SWEEP_TIME_BUDGET_MS = 240_000;
const REAPABLE_SESSION_STATUSES = [SESSION_STATUS.ACTIVE];

type StaleSessionCandidate = {
  artifactId: string;
  externalSessionId: string;
  lastActivityAt: Date;
};

export const staleSessionReaperService = {
  runStaleSessionSweep,
  getStaleSessionAgeHours,
};

function isLockTimeoutError(error: unknown): boolean {
  if (getPrismaRawQuerySqlState(error) === "55P03") {
    return true;
  }
  if (error instanceof Error) {
    if (LOCK_TIMEOUT_MESSAGE_RE.test(error.message)) {
      return true;
    }
    if ("cause" in error && error.cause instanceof Error) {
      return LOCK_TIMEOUT_MESSAGE_RE.test(error.cause.message);
    }
  }
  return false;
}

export type StaleSessionSweepResult = {
  scanned: number;
  reaped: number;
  skippedByRecheck: number;
  skippedByContention: number;
  failed: number;
  deferred: number;
  hasMore: boolean;
};
