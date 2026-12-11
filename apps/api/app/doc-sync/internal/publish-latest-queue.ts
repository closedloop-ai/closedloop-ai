import {
  DocSyncRequestKind,
  Prisma,
  type TransactionClient,
} from "@repo/database";
import {
  DOC_SYNC_REQUEST_BASE_BACKOFF_MS,
  type DocSyncRequestClaim,
  enqueueDocSyncRequestTx,
} from "@/app/doc-sync/outbox/request-queue";

export type PublishLatestClaim = DocSyncRequestClaim<
  typeof DocSyncRequestKind.PUBLISH_LATEST
>;

export async function enqueuePublishLatestTx(
  tx: TransactionClient,
  input: { organizationId: string; artifactId: string },
  now = new Date()
): Promise<void> {
  await enqueueDocSyncRequestTx(
    tx,
    {
      organizationId: input.organizationId,
      kind: DocSyncRequestKind.PUBLISH_LATEST,
      subjectKey: input.artifactId,
      artifactId: input.artifactId,
      marksMode: null,
      onConflictSet: [
        Prisma.sql`next_attempt_at = LEAST(
          doc_sync_requests.next_attempt_at,
          EXCLUDED.next_attempt_at
        )`,
      ],
    },
    now
  );
}

export async function cancelPublishLatestTx(
  tx: TransactionClient,
  input: { organizationId: string; artifactId: string },
  now = new Date()
): Promise<void> {
  const marksNotBefore = new Date(
    now.getTime() + DOC_SYNC_REQUEST_BASE_BACKOFF_MS
  );
  await tx.$executeRaw(Prisma.sql`
    WITH cancelled AS (
      DELETE FROM doc_sync_requests
      WHERE kind = CAST(${DocSyncRequestKind.PUBLISH_LATEST} AS "DocSyncRequestKind")
        AND subject_key = ${input.artifactId}
        AND organization_id = CAST(${input.organizationId} AS UUID)
      RETURNING attempts
    )
    UPDATE doc_sync_requests
    SET next_attempt_at = GREATEST(next_attempt_at, ${marksNotBefore}),
        updated_at = ${now}
    WHERE kind = CAST(${DocSyncRequestKind.COMMENT_MARKS} AS "DocSyncRequestKind")
      AND subject_key = ${input.artifactId}
      AND EXISTS (SELECT 1 FROM cancelled WHERE attempts > 0)
  `);
}

export const PUBLISH_LATEST_MAX_ATTEMPTS = 10;
