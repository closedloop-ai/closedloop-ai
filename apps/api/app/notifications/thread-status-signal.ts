import { Prisma, type TransactionClient } from "@repo/database";
import { InboxChangeKind } from "@repo/realtime-contract/signals";
import { emitInboxChanges } from "./inbox-signal";

export async function emitThreadStatusChanged(
  tx: Pick<TransactionClient, "$queryRaw" | "$executeRaw">,
  threadId: string
): Promise<void> {
  const rows = await tx.$queryRaw<
    { id: string; organizationId: string; recipientId: string }[]
  >(Prisma.sql`
    SELECT n.id, n.organization_id AS "organizationId", n.recipient_id AS "recipientId"
    FROM comment_threads t
    JOIN notifications n
      ON n.organization_id = t.organization_id
      AND n.thread_id = t.id::text
    WHERE t.id = ${threadId}::uuid
  `);
  if (rows.length === 0) {
    return;
  }
  await emitInboxChanges(
    tx,
    rows.map((row) => ({
      organizationId: row.organizationId,
      recipientId: row.recipientId,
      notificationId: row.id,
      change: InboxChangeKind.State,
    }))
  );
}
