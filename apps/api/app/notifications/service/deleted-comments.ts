import { Prisma, type TransactionClient } from "@repo/database";
import { chunksOf } from "@/lib/chunks-of";

export async function scrubDeletedCommentNotifications(
  tx: TransactionClient,
  organizationId: string,
  commentIds: readonly string[]
): Promise<void> {
  if (commentIds.length === 0) {
    return;
  }
  for (const ids of chunksOf(commentIds, 1000)) {
    await tx.$executeRaw(Prisma.sql`UPDATE notifications
      SET payload = payload - 'snippet'
      WHERE organization_id = ${organizationId}::uuid
        AND comment_id IN (${Prisma.join(ids.map((id) => Prisma.sql`${id}::uuid`))})
        AND payload ? 'snippet'`);
  }
}

export async function refreshCommentNotificationSnippets(
  tx: TransactionClient,
  organizationId: string,
  commentIds: readonly string[]
): Promise<void> {
  if (commentIds.length === 0) {
    return;
  }
  for (const ids of chunksOf(commentIds, 1000)) {
    await tx.$executeRaw(Prisma.sql`UPDATE notifications n
      SET payload = jsonb_set(COALESCE(n.payload, '{}'::jsonb), '{snippet}', to_jsonb(left(COALESCE(c.plain_text, ''), 140)))
      FROM comments c JOIN comment_threads t ON t.id = c.thread_id
      WHERE n.organization_id = ${organizationId}::uuid AND t.organization_id = n.organization_id
        AND n.comment_id = c.id AND c.deleted_at IS NULL
        AND c.id IN (${Prisma.join(ids.map((id) => Prisma.sql`${id}::uuid`))})`);
  }
}
