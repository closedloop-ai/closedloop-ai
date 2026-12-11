import { type Prisma, type PrismaClient, withDb } from "@repo/database";
import { log } from "@repo/observability/log";
import { getPrismaErrorCode } from "@/lib/db-utils";
import { storedIndexKeyCandidates } from "@/lib/index-key-projection";

export const TRANSCRIPT_BACKFILL_BATCH_SIZE = 500;

export type TranscriptBackfillResult = {
  summary: string;
  linked: number;
  unresolved: number;
  staleParent: number;
  exitCode: 0 | 1;
};

const FOREIGN_KEY_VIOLATION_CODE = "P2003";

type TxClient = Parameters<Parameters<typeof withDb.tx>[0]>[0];
type DbClient = TxClient | PrismaClient;

export const ORPHANED_TRANSCRIPT_WHERE: Prisma.SessionTranscriptWhereInput = {
  sessionDetailId: null,
};

export async function backfillOrphanTranscriptsBatch(
  db: DbClient,
  batchSize: number = TRANSCRIPT_BACKFILL_BATCH_SIZE
): Promise<{
  linked: number;
  unresolved: number;
  staleParent: number;
  scanned: number;
}> {
  const orphans = await db.sessionTranscript.findMany({
    where: ORPHANED_TRANSCRIPT_WHERE,
    select: { computeTargetId: true, externalSessionId: true },
    take: batchSize,
  });
  if (orphans.length === 0) {
    return { linked: 0, unresolved: 0, staleParent: 0, scanned: 0 };
  }

  const identities = new Map<string, BatchIdentity>();
  for (const orphan of orphans) {
    const key = sessionDetailKey(
      orphan.computeTargetId,
      orphan.externalSessionId
    );
    if (identities.has(key)) {
      continue;
    }
    identities.set(key, {
      computeTargetId: orphan.computeTargetId,
      externalSessionId: orphan.externalSessionId,
      candidates: storedIndexKeyCandidates(orphan.externalSessionId),
    });
  }

  const artifactIdByStoredKey = await readSessionDetailArtifactIds(
    db,
    identities
  );

  let linked = 0;
  let unresolved = 0;
  let staleParent = 0;
  for (const identity of identities.values()) {
    const artifactId = await resolveArtifactId(
      db,
      identity,
      artifactIdByStoredKey
    );
    if (!artifactId) {
      unresolved += 1;
      continue;
    }
    const count = await linkIdentityTranscripts(db, identity, artifactId);
    if (count === null) {
      staleParent += 1;
      continue;
    }
    linked += count;
  }

  return { linked, unresolved, staleParent, scanned: orphans.length };
}

export const transcriptBackfillService = {
  async runBackfill(): Promise<TranscriptBackfillResult> {
    try {
      let linked = 0;
      let unresolved = 0;
      let staleParent = 0;
      for (;;) {
        const batch = await withDb((db) => backfillOrphanTranscriptsBatch(db));
        linked += batch.linked;
        unresolved += batch.unresolved;
        staleParent += batch.staleParent;
        if (
          batch.scanned < TRANSCRIPT_BACKFILL_BATCH_SIZE ||
          batch.linked === 0
        ) {
          break;
        }
      }
      return {
        summary: `Re-linked ${linked} orphaned transcript(s); ${unresolved} awaiting session metadata; ${staleParent} identity/identities whose session was deleted mid-run`,
        linked,
        unresolved,
        staleParent,
        exitCode: 0,
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      log.error("[backfill-orphan-transcripts] backfill sweep failed", {
        error: message,
      });
      return {
        summary: `Orphan transcript backfill failed: ${message}`,
        linked: 0,
        unresolved: 0,
        staleParent: 0,
        exitCode: 1,
      };
    }
  },
};

type BatchIdentity = {
  computeTargetId: string;
  externalSessionId: string;
  candidates: string[];
};

function sessionDetailKey(
  computeTargetId: string,
  externalSessionId: string
): string {
  return `${computeTargetId}\u0000${externalSessionId}`;
}

async function readSessionDetailArtifactIds(
  db: DbClient,
  identities: Map<string, BatchIdentity>
): Promise<Map<string, string>> {
  const rows = await db.sessionDetail.findMany({
    where: {
      OR: [...identities.values()].map((identity) => ({
        computeTargetId: identity.computeTargetId,
        externalSessionId: { in: identity.candidates },
      })),
    },
    select: {
      artifactId: true,
      computeTargetId: true,
      externalSessionId: true,
    },
  });
  return new Map(
    rows.map((row) => [
      sessionDetailKey(row.computeTargetId, row.externalSessionId),
      row.artifactId,
    ])
  );
}

async function resolveArtifactId(
  db: DbClient,
  identity: BatchIdentity,
  artifactIdByStoredKey: Map<string, string>
): Promise<string | undefined> {
  const matched = new Set(
    identity.candidates
      .map((candidate) =>
        artifactIdByStoredKey.get(
          sessionDetailKey(identity.computeTargetId, candidate)
        )
      )
      .filter((artifactId): artifactId is string => artifactId !== undefined)
  );
  if (matched.size <= 1) {
    const [only] = matched;
    return only;
  }
  const detail = await db.sessionDetail.findFirst({
    where: {
      computeTargetId: identity.computeTargetId,
      externalSessionId: { in: identity.candidates },
    },
    select: { artifactId: true },
  });
  return detail?.artifactId;
}

async function linkIdentityTranscripts(
  db: DbClient,
  identity: BatchIdentity,
  artifactId: string
): Promise<number | null> {
  try {
    const result = await db.sessionTranscript.updateMany({
      where: {
        computeTargetId: identity.computeTargetId,
        externalSessionId: identity.externalSessionId,
        sessionDetailId: null,
      },
      data: { sessionDetailId: artifactId },
    });
    return result.count;
  } catch (error) {
    if (getPrismaErrorCode(error) !== FOREIGN_KEY_VIOLATION_CODE) {
      throw error;
    }
    return null;
  }
}
