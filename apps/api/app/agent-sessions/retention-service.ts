import {
  type Prisma,
  type PrismaClient,
  SessionOrigin,
  withDb,
} from "@repo/database";
import { log } from "@repo/observability/log";
import { purgeTranscriptObjectsBestEffort } from "@/lib/transcript-object-purge";
import {
  readLinkedTranscriptIds,
  reclaimSessionTranscripts,
} from "./retention-transcript-reclaim";
import { resolvePositiveEnvNumber } from "./service/env-config";

export const FALLBACK_SESSION_RETENTION_DAYS = 365;

const MS_PER_DAY = 24 * 60 * 60 * 1000;

export const INCOMPLETE_INVOCATION_GENERATION_RETENTION_HOURS = 24;

export const INCOMPLETE_INVOCATION_GENERATION_DELETE_BATCH_SIZE = 100;

export type IncompleteInvocationGenerationBatchResult = {
  candidateCount: number;
  deleted: number;
};

export const SESSION_DELETE_BATCH_SIZE = 500;

export type SessionRetentionResult = {
  summary: string;

  cutoff: string;
  retentionDays: number;
  deleted: number;
  exitCode: 0 | 1;
};

type TxClient = Parameters<Parameters<typeof withDb.tx>[0]>[0];
type DbClient = TxClient | PrismaClient;

export function getSessionRetentionDays(): number {
  return resolvePositiveEnvNumber(
    "SESSION_RETENTION_DAYS",
    FALLBACK_SESSION_RETENTION_DAYS
  );
}

export function retentionCutoff(now: Date, retentionDays: number): Date {
  return new Date(now.getTime() - retentionDays * MS_PER_DAY);
}

export function expiredSessionWhere(
  cutoff: Date
): Prisma.SessionDetailWhereInput {
  return {
    origin: SessionOrigin.DESKTOP_SYNC,
    lastActivityAt: { lt: cutoff },
  };
}

export type ExpiredSessionsBatchResult = {
  candidateCount: number;

  deleted: number;

  transcriptKeys: string[];
};

export async function purgeExpiredSessionsBatch(
  db: DbClient,
  cutoff: Date,
  batchSize: number = SESSION_DELETE_BATCH_SIZE
): Promise<ExpiredSessionsBatchResult> {
  const expired = await db.sessionDetail.findMany({
    where: expiredSessionWhere(cutoff),
    select: {
      artifactId: true,
      computeTargetId: true,
      externalSessionId: true,
    },

    orderBy: [{ lastActivityAt: "asc" }, { artifactId: "asc" }],
    take: batchSize,
  });
  if (expired.length === 0) {
    return { candidateCount: 0, deleted: 0, transcriptKeys: [] };
  }
  const artifactIds = expired.map((s) => s.artifactId);
  // ISS-10182: read before the delete nulls the `SetNull` link.
  const linkedTranscripts = await readLinkedTranscriptIds(db, expired);

  const result = await db.artifact.deleteMany({
    where: { id: { in: artifactIds }, session: expiredSessionWhere(cutoff) },
  });

  // nullable `sessionDetailId` FK alone (ISS-10182 ORs it in, read before the
  // delete, for the one pair the identity cannot reach). A transcript uploaded before the metadata

  const survivors = await db.sessionDetail.findMany({
    where: { artifactId: { in: artifactIds } },
    select: { artifactId: true },
  });
  const survivingIds = new Set(survivors.map((s) => s.artifactId));
  const vanished = expired.filter((s) => !survivingIds.has(s.artifactId));
  if (vanished.length === 0) {
    return {
      candidateCount: expired.length,
      deleted: result.count,
      transcriptKeys: [],
    };
  }
  // ISS-8200 / ISS-10182: `s.externalSessionId` was READ BACK out of
  // `SessionDetail`, so it can be projected while a pre-ISS-8125 transcript row
  // still holds the raw value; `reclaimSessionTranscripts` resolves both pairs.
  return {
    candidateCount: expired.length,
    deleted: result.count,
    transcriptKeys: await reclaimSessionTranscripts(
      db,
      vanished,
      linkedTranscripts
    ),
  };
}

export async function purgeIncompleteInvocationGenerationsBatch(
  db: DbClient,
  cutoff: Date,
  batchSize: number = INCOMPLETE_INVOCATION_GENERATION_DELETE_BATCH_SIZE
): Promise<IncompleteInvocationGenerationBatchResult> {
  const incompleteWhere = {
    activeAt: null,
    completedAt: null,
    updatedAt: { lt: cutoff },
  } satisfies Prisma.AgentComponentInvocationGenerationWhereInput;
  const generations = await db.agentComponentInvocationGeneration.findMany({
    where: incompleteWhere,
    select: { id: true },
    orderBy: [{ updatedAt: "asc" }, { id: "asc" }],
    take: batchSize,
  });
  if (generations.length === 0) {
    return { candidateCount: 0, deleted: 0 };
  }
  const result = await db.agentComponentInvocationGeneration.deleteMany({
    where: {
      id: { in: generations.map((generation) => generation.id) },
      ...incompleteWhere,
    },
  });
  return { candidateCount: generations.length, deleted: result.count };
}

export const sessionRetentionService = {
  async runRetentionSweep(
    now: Date = new Date(),
    retentionDays: number = getSessionRetentionDays()
  ): Promise<SessionRetentionResult> {
    const cutoff = retentionCutoff(now, retentionDays);
    const incompleteInvocationCutoff = new Date(
      now.getTime() -
        INCOMPLETE_INVOCATION_GENERATION_RETENTION_HOURS * 60 * 60 * 1000
    );
    try {
      let deletedIncompleteInvocationGenerations = 0;
      for (;;) {
        const batch = await withDb.tx((tx) =>
          purgeIncompleteInvocationGenerationsBatch(
            tx,
            incompleteInvocationCutoff
          )
        );
        deletedIncompleteInvocationGenerations += batch.deleted;

        if (
          batch.candidateCount <
          INCOMPLETE_INVOCATION_GENERATION_DELETE_BATCH_SIZE
        ) {
          break;
        }
      }

      let deleted = 0;
      let vanishedExpiredCandidates = 0;
      for (;;) {
        const batch = await withDb.tx((tx) =>
          purgeExpiredSessionsBatch(tx, cutoff)
        );
        deleted += batch.deleted;

        await purgeTranscriptObjectsBestEffort(
          batch.transcriptKeys,
          "[cleanup-expired-sessions] failed to purge transcript objects after session retention delete",
          { cutoff: cutoff.toISOString() }
        );

        if (batch.deleted < batch.candidateCount) {
          vanishedExpiredCandidates += batch.candidateCount - batch.deleted;
          log.warn(
            "[cleanup-expired-sessions] expired session candidates vanished between select and delete",
            {
              candidateCount: batch.candidateCount,
              deleted: batch.deleted,
              cutoff: cutoff.toISOString(),
            }
          );
        }

        if (batch.candidateCount < SESSION_DELETE_BATCH_SIZE) {
          break;
        }
      }
      return {
        summary: `Deleted ${deleted} expired desktop session(s) inactive > ${retentionDays}d (cutoff ${cutoff.toISOString()}) and ${deletedIncompleteInvocationGenerations} incomplete invocation generation(s) older than ${INCOMPLETE_INVOCATION_GENERATION_RETENTION_HOURS}h${vanishedExpiredCandidates > 0 ? ` (${vanishedExpiredCandidates} expired session candidate(s) vanished between select and delete)` : ""}`,
        cutoff: cutoff.toISOString(),
        retentionDays,
        deleted,
        exitCode: 0,
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      log.error("[cleanup-expired-sessions] retention sweep failed", {
        error: message,
        retentionDays,
        cutoff: cutoff.toISOString(),
      });
      return {
        summary: `Session retention sweep failed: ${message}`,
        cutoff: cutoff.toISOString(),
        retentionDays,
        deleted: 0,
        exitCode: 1,
      };
    }
  },
};
