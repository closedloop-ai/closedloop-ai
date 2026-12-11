import {
  CommentReanchorMode,
  DocSyncRequestKind,
  Prisma,
  type TransactionClient,
} from "@repo/database";
import {
  type DocSyncRequestClaim,
  enqueueDocSyncRequestTx,
} from "@/app/doc-sync/outbox/request-queue";

export type ReanchorClaim = DocSyncRequestClaim<
  typeof DocSyncRequestKind.COMMENT_MARKS
>;

export async function enqueueReanchorTx(
  tx: TransactionClient,
  input: {
    organizationId: string;
    artifactId: string;
    mode: CommentReanchorMode;
    removeClosedMarks?: boolean;
    notBefore?: Date;
  },
  now = new Date()
): Promise<void> {
  await enqueueDocSyncRequestTx(
    tx,
    {
      organizationId: input.organizationId,
      kind: DocSyncRequestKind.COMMENT_MARKS,
      subjectKey: input.artifactId,
      artifactId: input.artifactId,
      marksMode: input.mode,
      removeClosedMarks: input.removeClosedMarks,
      onConflictSet: [
        Prisma.sql`remove_closed_marks =
          doc_sync_requests.remove_closed_marks OR EXCLUDED.remove_closed_marks`,
        Prisma.sql`marks_mode = CASE
          WHEN doc_sync_requests.marks_mode = CAST(${CommentReanchorMode.FULL} AS "CommentReanchorMode")
            OR EXCLUDED.marks_mode = CAST(${CommentReanchorMode.FULL} AS "CommentReanchorMode")
            THEN CAST(${CommentReanchorMode.FULL} AS "CommentReanchorMode")
          ELSE CAST(${CommentReanchorMode.MISSING} AS "CommentReanchorMode")
        END`,
      ],
      notBefore: input.notBefore,
    },
    now
  );
}

export const REANCHOR_MAX_ATTEMPTS = 10;
