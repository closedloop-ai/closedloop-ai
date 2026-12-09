/**
 * @file retention-transcript-reclaim.ts
 * @description The `SessionTranscript` reclaim both retention sweeps run after
 * their artifact delete (`retention-service.ts`, `phantom-retention-service.ts`).
 *
 * Rows are matched by session IDENTITY `(computeTargetId, externalSessionId)`,
 * which survives the cascade, so an unlinked transcript (`sessionDetailId` still
 * null) is reclaimed too. ISS-8200: the identity read back from `SessionDetail`
 * is resolved with the stored-value rule, which covers a projected transcript
 * beside a raw session.
 *
 * ISS-10182: the opposite pair — a PROJECTED `SessionDetail.externalSessionId`
 * whose transcript row is still RAW from before ISS-8125 — has no candidate the
 * identity can derive, because a projection is not invertible (ISS-8254). Such a
 * row is recovered through its `sessionDetailId` link instead, OR-ed with the
 * identity tuple. That link is `onDelete: SetNull`, so it is read BEFORE the
 * artifact delete ({@link readLinkedTranscriptIds}) and only for sessions whose
 * stored identity is projected; every other session's candidates already cover
 * both spellings, so ordinary sweeps pay no extra read. A raw transcript of a
 * projected session that was never linked is still unreachable: neither its
 * identity nor a link names it.
 */
import type { Prisma, TransactionClient } from "@repo/database";
import {
  IndexKeyOrigin,
  indexKeyLookupCandidates,
} from "@/lib/index-key-lookup";
import { hasProjectedIndexKeyShape } from "@/lib/index-key-projection";

type TranscriptDb = Pick<TransactionClient, "sessionTranscript">;

/** A swept session, as both sweeps select it from `SessionDetail`. */
export type ReclaimableSession = {
  artifactId: string;
  computeTargetId: string;
  externalSessionId: string;
};

/** Transcript row ids linked to each swept session, keyed by `artifactId`. */
export type LinkedTranscriptIds = ReadonlyMap<string, readonly string[]>;

/**
 * Snapshot the transcript rows linked to the sessions whose stored identity is
 * projected. Must run before the artifact delete nulls the link.
 */
export async function readLinkedTranscriptIds(
  db: TranscriptDb,
  sessions: readonly ReclaimableSession[]
): Promise<LinkedTranscriptIds> {
  const projectedIds = sessions
    .filter((s) => hasProjectedIndexKeyShape(s.externalSessionId))
    .map((s) => s.artifactId);
  const linked = new Map<string, string[]>();
  if (projectedIds.length === 0) {
    return linked;
  }
  const rows = await db.sessionTranscript.findMany({
    where: { sessionDetailId: { in: projectedIds } },
    select: { id: true, sessionDetailId: true },
  });
  for (const row of rows) {
    if (row.sessionDetailId === null) {
      continue;
    }
    const ids = linked.get(row.sessionDetailId) ?? [];
    ids.push(row.id);
    linked.set(row.sessionDetailId, ids);
  }
  return linked;
}

/**
 * Delete the transcript rows owned by `purged` and return their non-empty
 * `objectStorageKey`s for the caller's post-commit S3 purge.
 */
export async function reclaimSessionTranscripts(
  db: TranscriptDb,
  purged: readonly ReclaimableSession[],
  linked: LinkedTranscriptIds
): Promise<string[]> {
  if (purged.length === 0) {
    return [];
  }
  const where: Prisma.SessionTranscriptWhereInput = {
    OR: [
      ...purged.map((s) => ({
        computeTargetId: s.computeTargetId,
        externalSessionId: {
          in: indexKeyLookupCandidates(
            s.externalSessionId,
            IndexKeyOrigin.Stored
          ),
        },
      })),
      ...linkedTranscriptPredicate(purged, linked),
    ],
  };
  const transcripts = await db.sessionTranscript.findMany({
    where,
    select: { objectStorageKey: true },
  });
  await db.sessionTranscript.deleteMany({ where });
  return transcripts
    .map((t) => t.objectStorageKey)
    .filter((key) => key.length > 0);
}

function linkedTranscriptPredicate(
  purged: readonly ReclaimableSession[],
  linked: LinkedTranscriptIds
): Prisma.SessionTranscriptWhereInput[] {
  const ids = purged.flatMap((s) => linked.get(s.artifactId) ?? []);
  return ids.length === 0 ? [] : [{ id: { in: ids } }];
}
