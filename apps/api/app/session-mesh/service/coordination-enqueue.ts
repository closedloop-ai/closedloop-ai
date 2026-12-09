import { isSessionMeshPersonAgentId } from "@repo/api/src/types/session-mesh-local";
import type { Prisma } from "@repo/database";
import {
  DELIVERY_BATCH,
  enrichPendingMeshRecipient,
} from "./coordination-enrich";
import { MeshCoordinationEvidenceKind } from "./coordination-evidence";
import {
  captureMeshSessionIdentity,
  type MeshSessionIdentitySnapshot,
} from "./mesh-session-identity";

export async function enqueueMeshCommunication(
  db: Prisma.TransactionClient,
  input: {
    organizationId: string;
    userId: string;
    agentId: string;
    messageIds?: string[];
    deliveryIds?: string[];
    kind: MeshCoordinationEvidenceKind;
    observedAt: Date;
    evidenceMessageId?: string;
    recipientIdentity?: MeshSessionIdentitySnapshot;
  }
): Promise<void> {
  if (!(input.messageIds?.length || input.deliveryIds?.length)) {
    return;
  }
  if (isSessionMeshPersonAgentId(input.agentId)) {
    return;
  }
  const deliveryWhere: Prisma.SessionMeshDeliveryWhereInput = {
    organizationId: input.organizationId,
    recipientUserId: input.userId,
    recipientAgentId: input.agentId,
    message: { organizationId: input.organizationId },
    ...(input.deliveryIds ? { id: { in: input.deliveryIds } } : {}),
    ...(input.messageIds ? { messageId: { in: input.messageIds } } : {}),
  };
  if (input.kind === MeshCoordinationEvidenceKind.Delivered) {
    deliveryWhere.deliveredAt = { not: null };
  } else if (input.kind === MeshCoordinationEvidenceKind.Acknowledged) {
    deliveryWhere.acknowledgedAt = { not: null };
  }
  const deliveries = await db.sessionMeshDelivery.findMany({
    where: deliveryWhere,
    include: { message: true },
    take: DELIVERY_BATCH,
    orderBy: { id: "asc" },
  });
  if (deliveries.length === 0) {
    return;
  }
  let recipient = input.recipientIdentity;
  if (!recipient) {
    const presence = await db.sessionMeshPresence.findFirst({
      where: {
        organizationId: input.organizationId,
        userId: input.userId,
        agentId: input.agentId,
        expiresAt: { gt: input.observedAt },
      },
      select: { harness: true, lineage: true },
    });
    recipient = captureMeshSessionIdentity({
      userId: input.userId,
      agentId: input.agentId,
      harness: presence?.harness,
      lineage: presence?.lineage,
    });
  }
  const recipientSnapshot = recipient;
  await db.sessionMeshCoordinationEvent.createMany({
    data: deliveries.flatMap((delivery) => {
      const message = delivery.message;
      if (
        !message.authorAgentId ||
        isSessionMeshPersonAgentId(message.authorAgentId)
      ) {
        return [];
      }
      return [
        {
          organizationId: input.organizationId,
          deliveryId: delivery.id,
          messageId: message.id,
          authorUserId: message.authorUserId,
          authorAgentId: message.authorAgentId,
          authorIdentity:
            message.authorIdentity ?? legacyAuthorIdentity(message),
          recipientUserId: input.userId,
          recipientAgentId: input.agentId,
          recipientIdentity: recipientSnapshot,
          observedAt: input.observedAt,
          latestObservedAt: input.observedAt,
          evidenceKind: input.kind,
          evidenceMessageId: input.evidenceMessageId,
          nextAttemptAt: input.observedAt,
        },
      ];
    }),
    skipDuplicates: true,
  });
  await enrichPendingMeshRecipient(
    db,
    {
      organizationId: input.organizationId,
      userId: input.userId,
      agentId: input.agentId,
      deliveryIds: deliveries.map((delivery) => delivery.id),
      observedAt: input.observedAt,
    },
    recipientSnapshot
  );
}

export function enqueueMeshDisposition(
  db: Prisma.TransactionClient,
  input: {
    organizationId: string;
    userId: string;
    agentId: string;
    messageId: string;
    status: string;
  },
  observedAt: Date
) {
  if (
    input.status === MeshCoordinationEvidenceKind.Delivered ||
    input.status === MeshCoordinationEvidenceKind.Acknowledged
  ) {
    return enqueueMeshCommunication(db, {
      organizationId: input.organizationId,
      userId: input.userId,
      agentId: input.agentId,
      messageIds: [input.messageId],
      kind: input.status,
      observedAt,
    });
  }
  return Promise.resolve();
}

function legacyAuthorIdentity(message: {
  authorUserId: string;
  authorAgentId: string | null;
  lineage: unknown;
}) {
  const agentId = message.authorAgentId ?? "";
  return captureMeshSessionIdentity({
    userId: message.authorUserId,
    agentId,
    harness: undefined,
    lineage: message.lineage,
  });
}
