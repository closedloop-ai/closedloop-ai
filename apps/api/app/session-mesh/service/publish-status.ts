import { withDb } from "@repo/database";
import { storedMeshRecipientOutcomes } from "./publish-recipients";

const PENDING_STATUSES: readonly string[] = ["queued", "attempted", "held"];

export function readAuthoredMessageStatus(
  input: { organizationId: string; userId: string } & (
    | { messageId: string }
    | { idempotencyKey: string }
  )
) {
  return withDb(async (db) => {
    const now = new Date();
    const message = await db.sessionMeshMessage.findFirst({
      where: {
        organizationId: input.organizationId,
        authorUserId: input.userId,
        ...("messageId" in input
          ? { id: input.messageId }
          : { idempotencyKey: input.idempotencyKey }),
      },
      select: {
        id: true,
        kind: true,
        idempotencyKey: true,
        authorAgentId: true,
        createdAt: true,
        expiresAt: true,
      },
    });
    if (!message) {
      return null;
    }
    const [deliveries, published] = await Promise.all([
      db.sessionMeshDelivery.findMany({
        where: { organizationId: input.organizationId, messageId: message.id },
        select: {
          recipientAgentId: true,
          status: true,
          queuedAt: true,
          deliveredAt: true,
          acknowledgedAt: true,
        },
        orderBy: { id: "asc" },
        take: 501,
      }),
      db.sessionMeshMetricEvent.findFirst({
        where: {
          organizationId: input.organizationId,
          messageId: message.id,
          eventType: "message_published",
        },
        select: { metadata: true },
      }),
    ]);
    const expired = message.expiresAt <= now;
    const current = new Map(
      deliveries.map((row) => [
        row.recipientAgentId,
        {
          status:
            expired && PENDING_STATUSES.includes(row.status)
              ? "expired"
              : row.status,
          queuedAt: row.queuedAt,
          deliveredAt: row.deliveredAt,
          acknowledgedAt: row.acknowledgedAt,
        },
      ])
    );
    const named = storedMeshRecipientOutcomes(published?.metadata);
    return {
      message,
      deliveries: Math.min(deliveries.length, 500),
      ...(deliveries.length > 500 ? { deliveriesTruncated: true } : {}),
      ...(named
        ? {
            recipients: named.map((recipient) => ({
              ...recipient,
              ...(current.has(recipient.agentId)
                ? { delivery: current.get(recipient.agentId) }
                : {}),
            })),
          }
        : {}),
    };
  });
}
