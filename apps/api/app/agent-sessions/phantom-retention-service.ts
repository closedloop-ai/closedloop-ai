import {
  type Prisma,
  type PrismaClient,
  SessionOrigin,
  withDb,
} from "@repo/database";
import { log } from "@repo/observability/log";
import { purgeTranscriptObjectsBestEffort } from "@/lib/transcript-object-purge";
import {
  SESSION_DELETE_BATCH_SIZE,
  type SessionRetentionResult,
} from "./retention-service";
import {
  readLinkedTranscriptIds,
  reclaimSessionTranscripts,
} from "./retention-transcript-reclaim";
import { resolvePositiveEnvNumber } from "./service/env-config";
import {
  SESSION_HAS_PR_WHERE,
  SESSION_IDLE_WHERE,
} from "./service/query-builder";

export const FALLBACK_PHANTOM_SESSION_AGE_HOURS = 24;

const MS_PER_HOUR = 60 * 60 * 1000;

export function getPhantomSessionAgeHours(): number {
  return resolvePositiveEnvNumber(
    "PHANTOM_SESSION_AGE_HOURS",
    FALLBACK_PHANTOM_SESSION_AGE_HOURS
  );
}

export function phantomCutoff(now: Date, ageHours: number): Date {
  return new Date(now.getTime() - ageHours * MS_PER_HOUR);
}

type TxClient = Parameters<Parameters<typeof withDb.tx>[0]>[0];
type DbClient = TxClient | PrismaClient;

export function phantomSessionWhere(
  cutoff: Date,
  orgId: string | null
): Prisma.SessionDetailWhereInput {
  const idleAged: Prisma.SessionDetailWhereInput = {
    origin: SessionOrigin.DESKTOP_SYNC,
    AND: [
      SESSION_IDLE_WHERE,
      { lastActivityAt: { lt: cutoff } },
      { NOT: SESSION_HAS_PR_WHERE },
      { pendingChunkRevision: null },

      { invocationGenerations: { none: {} } },
    ],
  };
  if (orgId) {
    idleAged.artifact = { is: { organizationId: orgId } };
  }
  return idleAged;
}

export type PhantomSessionsBatchResult = {
  candidateCount: number;

  deleted: number;

  deletedSessionIds: string[];

  deletedSessionIdsComplete: boolean;

  transcriptKeys: string[];
};

export async function purgePhantomSessionsBatch(
  db: DbClient,
  cutoff: Date,
  orgId: string | null,
  batchSize: number = SESSION_DELETE_BATCH_SIZE
): Promise<PhantomSessionsBatchResult> {
  const phantoms = await db.sessionDetail.findMany({
    where: phantomSessionWhere(cutoff, orgId),
    select: {
      artifactId: true,
      computeTargetId: true,
      externalSessionId: true,
    },

    orderBy: [{ lastActivityAt: "asc" }, { artifactId: "asc" }],
    take: batchSize,
  });
  if (phantoms.length === 0) {
    return {
      candidateCount: 0,
      deleted: 0,
      deletedSessionIds: [],
      deletedSessionIdsComplete: true,
      transcriptKeys: [],
    };
  }
  const artifactIds = phantoms.map((s) => s.artifactId);
  // ISS-10182: read before the delete nulls the `SetNull` link.
  const linkedTranscripts = await readLinkedTranscriptIds(db, phantoms);

  const result = await db.artifact.deleteMany({
    where: {
      id: { in: artifactIds },
      session: { is: { pendingChunkRevision: null } },
    },
  });
  const deletedSessionIdsComplete = result.count === artifactIds.length;
  const purged = await resolvePurgedCandidates(
    db,
    phantoms,
    deletedSessionIdsComplete
  );
  // Runs AFTER the artifact delete so a spared session keeps its transcript.
  const transcriptKeys = await reclaimSessionTranscripts(
    db,
    purged,
    linkedTranscripts
  );
  return {
    candidateCount: phantoms.length,
    deleted: result.count,
    deletedSessionIds: deletedSessionIdsComplete ? artifactIds : [],
    deletedSessionIdsComplete,
    transcriptKeys,
  };
}

export const phantomRetentionService = {
  async runPhantomSweep(
    now: Date = new Date(),
    ageHours: number = getPhantomSessionAgeHours(),
    orgId: string | null = null
  ): Promise<PhantomSessionRetentionResult> {
    const cutoff = phantomCutoff(now, ageHours);
    let deleted = 0;
    let spared = 0;
    const deletedSessionIds: string[] = [];
    let deletedSessionIdsComplete = true;
    try {
      for (;;) {
        const batch = await withDb.tx((tx) =>
          purgePhantomSessionsBatch(tx, cutoff, orgId)
        );
        deleted += batch.deleted;

        spared += batch.candidateCount - batch.deleted;
        const remainingIdCapacity =
          MAX_LOGGED_PHANTOM_SESSION_IDS - deletedSessionIds.length;
        const batchIdsFit =
          batch.deletedSessionIds.length <= remainingIdCapacity;
        deletedSessionIdsComplete =
          deletedSessionIdsComplete &&
          batch.deletedSessionIdsComplete &&
          batchIdsFit;
        deletedSessionIds.push(
          ...batch.deletedSessionIds.slice(0, remainingIdCapacity)
        );

        await purgeTranscriptObjectsBestEffort(
          batch.transcriptKeys,
          "[cleanup-phantom-sessions] failed to purge transcript objects after phantom session delete",
          { cutoff: cutoff.toISOString() }
        );

        if (batch.candidateCount < SESSION_DELETE_BATCH_SIZE) {
          break;
        }
      }
      return {
        summary: `Deleted ${deleted} phantom desktop session(s) idle > ${ageHours}h (cutoff ${cutoff.toISOString()})`,
        cutoff: cutoff.toISOString(),
        retentionDays: ageHours / 24,
        deleted,
        spared,
        deletedSessionIds,
        deletedSessionIdsComplete,
        exitCode: 0,
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      log.error("[cleanup-phantom-sessions] phantom sweep failed", {
        error: message,
        ageHours,
        cutoff: cutoff.toISOString(),
        deleted,
        spared,
        deletedSessionIds,
        deletedSessionIdsComplete,
      });
      let summary = `Phantom session sweep failed: ${message}`;
      if (deleted > 0) {
        summary = `Phantom session sweep failed after deleting ${deleted} session(s): ${message}`;
      }
      return {
        summary,
        cutoff: cutoff.toISOString(),
        retentionDays: ageHours / 24,
        deleted,
        spared,
        deletedSessionIds,
        deletedSessionIdsComplete,
        exitCode: 1,
      };
    }
  },
};

export type PhantomSessionRetentionResult = SessionRetentionResult & {
  spared: number;
  deletedSessionIds: string[];

  deletedSessionIdsComplete: boolean;
};

const MAX_LOGGED_PHANTOM_SESSION_IDS = 100;

type PhantomCandidate = {
  artifactId: string;
  computeTargetId: string;
  externalSessionId: string;
};

async function resolvePurgedCandidates(
  db: DbClient,
  phantoms: PhantomCandidate[],
  allDeleted: boolean
): Promise<PhantomCandidate[]> {
  if (allDeleted) {
    return phantoms;
  }
  const survivors = await db.sessionDetail.findMany({
    where: { artifactId: { in: phantoms.map((s) => s.artifactId) } },
    select: { artifactId: true },
  });
  const spared = new Set(survivors.map((s) => s.artifactId));
  return phantoms.filter((s) => !spared.has(s.artifactId));
}
