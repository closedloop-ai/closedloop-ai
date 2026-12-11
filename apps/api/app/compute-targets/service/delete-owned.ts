import { ArtifactType } from "@repo/api/src/types/artifact";
import { withDb } from "@repo/database";
import { log } from "@repo/observability/log";
import type { OrganizationWriteOutcome } from "@/lib/organization-write-receipt";
import type { RecordWriteInTransaction } from "@/lib/record-write-in-transaction";
import { purgeTranscriptObjectsBestEffort } from "@/lib/transcript-object-purge";

export async function deleteOwnedComputeTarget(
  id: string,
  organizationId: string,
  userId: string,
  recordWrite?: RecordWriteInTransaction<OrganizationWriteOutcome>
): Promise<boolean> {
  const outcome = await withDb.tx(
    async (tx) => {
      const locked = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT "id"
          FROM "compute_targets"
         WHERE "id" = ${id}::uuid
           AND "organization_id" = ${organizationId}::uuid
           AND "user_id" = ${userId}::uuid
         FOR UPDATE`;
      if (locked.length === 0) {
        return { deleted: false, transcriptKeys: [] as string[] };
      }
      await tx.artifact.deleteMany({
        where: {
          organizationId,
          type: ArtifactType.Session,
          session: { is: { computeTargetId: id } },
        },
      });
      const transcripts = await tx.sessionTranscript.findMany({
        where: { computeTargetId: id },
        select: { objectStorageKey: true },
      });
      await tx.sessionTranscript.deleteMany({
        where: { computeTargetId: id },
      });
      const deleted = await tx.computeTarget.deleteMany({ where: { id } });
      if (deleted.count > 0) {
        await recordWrite?.(tx, { changed: true });
      }
      return {
        deleted: deleted.count > 0,
        transcriptKeys: transcripts
          .map((t) => t.objectStorageKey)
          .filter((key): key is string => key.length > 0),
      };
    },
    { timeout: 30_000 }
  );

  if (outcome.deleted) {
    await purgeTranscriptObjectsBestEffort(
      outcome.transcriptKeys,
      "[compute-targets] failed to purge transcript objects after target delete",
      { computeTargetId: id, organizationId }
    );
  } else if (outcome.transcriptKeys.length > 0) {
    log.warn(
      "[compute-targets] transcript rows deleted but compute target row was already gone; S3 objects may be orphaned",
      {
        computeTargetId: id,
        organizationId,
        objectStorageKeys: outcome.transcriptKeys,
      }
    );
  }

  return outcome.deleted;
}
