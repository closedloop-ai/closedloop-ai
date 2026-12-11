import {
  ArtifactSubscriptionLevel,
  ArtifactSubscriptionOrigin,
  NotificationActorKind,
  NotificationSource,
  NotificationType,
} from "@repo/api/src/types/notification";
import type { OwnershipChangePayload } from "@repo/api/src/types/notification-api";
import type { TransactionClient } from "@repo/database";
import { setArtifactSubscription } from "./subscriptions";
import { type NotificationWrite, writeNotification } from "./write";

export type OwnershipChangedInput = {
  organizationId: string;
  artifactId?: string;
  projectId?: string;
  previousAssigneeId: string | null;
  assigneeId: string | null;
  actorId: string | null;
  actorKind?: NotificationActorKind;
  isCreate?: boolean;
};

export async function ownershipChanged(
  tx: TransactionClient,
  input: OwnershipChangedInput
): Promise<void> {
  if (!input.assigneeId || input.assigneeId === input.previousAssigneeId) {
    return;
  }
  const actorKind = input.actorKind ?? NotificationActorKind.User;
  const recipient = await tx.user.findFirst({
    where: {
      id: input.assigneeId,
      organizationId: input.organizationId,
      active: true,
    },
    select: { id: true },
  });
  if (!recipient) {
    return;
  }
  const target = await readEventTarget(tx, input);
  if (!target) {
    return;
  }
  if (input.artifactId) {
    await setArtifactSubscription(
      tx,
      {
        organizationId: input.organizationId,
        artifactId: input.artifactId,
        userId: recipient.id,
        level: ArtifactSubscriptionLevel.Subscribed,
      },
      ArtifactSubscriptionOrigin.Owner
    );
  }
  if (
    input.actorId === recipient.id &&
    !(input.isCreate && actorKind === NotificationActorKind.Agent)
  ) {
    return;
  }
  await writeNotification(tx, {
    ...target,
    organizationId: input.organizationId,
    recipientId: recipient.id,
    actorId: input.actorId,
    actorKind,
    type: NotificationType.OwnershipChange,
    source: NotificationSource.Native,
    payload: ownershipChangePayload(input),
  });
}

function ownershipChangePayload(
  input: Pick<OwnershipChangedInput, "previousAssigneeId" | "isCreate">
): OwnershipChangePayload {
  return {
    ...(input.previousAssigneeId
      ? { previousOwnerId: input.previousAssigneeId }
      : {}),
    ...(input.isCreate ? { created: true } : {}),
  };
}

export type DocumentMentionsInput = {
  organizationId: string;
  artifactId: string;
  actorId: string;
  mentionedUserIds: readonly string[];
};

export async function documentMentions(
  tx: TransactionClient,
  input: DocumentMentionsInput
): Promise<void> {
  const artifact = await tx.artifact.findFirst({
    where: { id: input.artifactId, organizationId: input.organizationId },
    select: { id: true, type: true, projectId: true },
  });
  if (!artifact) {
    return;
  }
  const users = await tx.user.findMany({
    where: {
      organizationId: input.organizationId,
      active: true,
      id: {
        in: [...input.mentionedUserIds],
        not: input.actorId,
      },
    },
    select: { id: true },
  });
  const allowed = new Set(users.map((user) => user.id));
  for (const userId of new Set(input.mentionedUserIds)) {
    if (!allowed.has(userId)) {
      continue;
    }
    await writeNotification(
      tx,
      {
        organizationId: input.organizationId,
        recipientId: userId,
        artifactId: artifact.id,
        artifactType: artifact.type,
        projectId: artifact.projectId,
        threadId: `doc:${artifact.id}:${userId}`,
        actorId: input.actorId,
        actorKind: NotificationActorKind.User,
        type: NotificationType.Mention,
        source: NotificationSource.Native,
        payload: { latestMentionedAt: new Date().toISOString() },
      },
      true
    );
  }
}

export async function directEvent(
  tx: TransactionClient,
  input: Omit<NotificationWrite, "threadId" | "commentId" | "type"> & {
    type:
      | typeof NotificationType.ReviewRequest
      | typeof NotificationType.CollaboratorAdded;
  }
): Promise<void> {
  if (input.actorId === input.recipientId) {
    return;
  }
  const recipient = await tx.user.findFirst({
    where: {
      organizationId: input.organizationId,
      id: input.recipientId,
      active: true,
    },
    select: { id: true },
  });
  if (!recipient) {
    return;
  }
  const target = await readEventTarget(tx, input);
  if (!target) {
    return;
  }
  await writeNotification(tx, { ...input, ...target });
}

async function readEventTarget(
  tx: TransactionClient,
  input: {
    organizationId: string;
    artifactId?: string | null;
    projectId?: string | null;
  }
) {
  if (input.artifactId) {
    const artifact = await tx.artifact.findFirst({
      where: { id: input.artifactId, organizationId: input.organizationId },
      select: { id: true, type: true, projectId: true },
    });
    return artifact
      ? {
          artifactId: artifact.id,
          artifactType: artifact.type,
          projectId: artifact.projectId,
        }
      : null;
  }
  if (input.projectId) {
    const project = await tx.project.findFirst({
      where: { id: input.projectId, organizationId: input.organizationId },
      select: { id: true },
    });
    return project ? { projectId: project.id } : null;
  }
  return {};
}
