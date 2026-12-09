import { createHash } from "node:crypto";
import {
  ArtifactSubscriptionLevel,
  NotificationActorKind,
  NotificationSource,
  NotificationType,
} from "@repo/api/src/types/notification";
import { isOrgAdminRole } from "@repo/api/src/types/org-admin-role";
import { SettingsPanelId } from "@repo/api/src/types/settings-panel";
import { buildSettingsPanelRoute } from "@repo/api/src/types/settings-route-links";
import {
  type ArtifactType,
  type Prisma,
  type TransactionClient,
  withDb,
} from "@repo/database";
import pLimit from "p-limit";
import { clerkService } from "@/lib/auth/clerk-service";
import { readInIdChunks } from "@/lib/session-pr-links-chunking";
import { isNotificationEnabled } from "./preferences";
import { writeNotifications } from "./write";

export type GitHubSyncActivityInput = {
  organizationId: string;
  artifactId: string;
  eventKey: string;
  type:
    | typeof NotificationType.ArtifactStatusChange
    | typeof NotificationType.PullRequestLinkChange;
  actorId?: string;
  occurredAt: Date;
  isInitialImport: boolean;
  isEcho: boolean;
  payload?: Prisma.InputJsonObject;
  source?: NotificationSource;
};

export const githubSyncNotificationService = {
  async activity(tx: TransactionClient, input: GitHubSyncActivityInput) {
    if (input.isInitialImport || input.isEcho) {
      return;
    }
    const artifact = await tx.artifact.findFirst({
      where: { id: input.artifactId, organizationId: input.organizationId },
      select: { id: true, type: true, projectId: true },
    });
    if (!artifact) {
      return;
    }
    const subscriptions = await tx.artifactSubscription.findMany({
      where: {
        organizationId: input.organizationId,
        artifactId: artifact.id,
        level: ArtifactSubscriptionLevel.Subscribed,
        ...(input.actorId ? { userId: { not: input.actorId } } : {}),
      },
      select: { userId: true },
    });
    const ids = subscriptions.map(({ userId }) => userId);
    const recipients = await readInIdChunks(
      ids,
      (userIds) =>
        tx.user.findMany({
          where: {
            organizationId: input.organizationId,
            active: true,
            id: { in: userIds },
          },
          select: { id: true },
        }),
      pLimit(1)
    );
    const preferences = await readInIdChunks(
      ids,
      (userIds) =>
        tx.notificationPreference.findMany({
          where: {
            organizationId: input.organizationId,
            type: input.type,
            userId: { in: userIds },
            OR: [{ scopeId: null }, { scopeId: artifact.projectId }],
          },
        }),
      pLimit(1)
    );
    const threadId = occurrenceKey(
      input.type,
      `${artifact.id}:${input.eventKey}`
    );
    await writeNotifications(
      tx,
      recipients
        .map(({ id }) => ({ userId: id }))
        .filter(({ userId }) =>
          isNotificationEnabled(
            preferences,
            userId,
            input.type,
            artifact.projectId
          )
        )
        .map(({ userId }) => ({
          organizationId: input.organizationId,
          recipientId: userId,
          artifactId: artifact.id,
          artifactType: artifact.type,
          projectId: artifact.projectId,
          threadId,
          type: input.type,
          source: input.source ?? NotificationSource.External,
          actorId: input.actorId,
          actorKind:
            input.source === NotificationSource.Native
              ? NotificationActorKind.User
              : NotificationActorKind.External,
          occurredAt: input.occurredAt,
          payload: input.payload,
        })),
      true
    );
  },

  async publicationFailure(
    tx: TransactionClient,
    input: {
      organizationId: string;
      artifactId?: string;
      projectId?: string;
      authorId: string;
      eventKey: string;
      occurredAt: Date;
      payload?: Prisma.InputJsonObject;
    }
  ) {
    const recipient = await tx.user.findFirst({
      where: {
        id: input.authorId,
        organizationId: input.organizationId,
        active: true,
      },
      select: { id: true },
    });
    if (!recipient) {
      return;
    }
    let target: {
      artifactId?: string;
      artifactType?: ArtifactType;
      projectId?: string | null;
    };
    if (input.artifactId) {
      const artifact = await tx.artifact.findFirst({
        where: { id: input.artifactId, organizationId: input.organizationId },
        select: { id: true, type: true, projectId: true },
      });
      if (!artifact) {
        return;
      }
      target = {
        artifactId: artifact.id,
        artifactType: artifact.type,
        projectId: artifact.projectId,
      };
    } else if (input.projectId) {
      const project = await tx.project.findFirst({
        where: { id: input.projectId, organizationId: input.organizationId },
        select: { id: true },
      });
      if (!project) {
        return;
      }
      target = { projectId: project.id };
    } else {
      return;
    }
    await writeNotifications(
      tx,
      [
        {
          ...target,
          organizationId: input.organizationId,
          recipientId: recipient.id,
          threadId: occurrenceKey(
            NotificationType.IntegrationSyncFailure,
            `${input.artifactId ?? input.projectId}:${input.eventKey}`
          ),
          type: NotificationType.IntegrationSyncFailure,
          source: NotificationSource.External,
          actorKind: NotificationActorKind.External,
          occurredAt: input.occurredAt,
          payload: input.payload,
        },
      ],
      true
    );
  },

  async failure(input: {
    organizationId: string;
    eventKey: string;
    occurredAt: Date;
    payload?: Prisma.InputJsonObject;
  }) {
    const organization = await withDb((db) =>
      db.organization.findFirst({
        where: { id: input.organizationId, active: true },
        select: { clerkId: true, slug: true },
      })
    );
    if (!organization) {
      return;
    }
    const clerkIds = new Set<string>();
    let offset = 0;
    while (true) {
      const page = await clerkService.listOrganizationMemberships({
        organizationId: organization.clerkId,
        limit: 100,
        offset,
      });
      for (const member of page.data) {
        if (member.userId && isOrgAdminRole(member.role)) {
          clerkIds.add(member.userId);
        }
      }
      offset += page.data.length;
      if (offset >= page.totalCount) {
        break;
      }
      if (!page.data.length) {
        throw new Error("Incomplete organization admin roster");
      }
    }
    await withDb.tx(async (tx) => {
      const users = await readInIdChunks(
        [...clerkIds],
        (ids) =>
          tx.user.findMany({
            where: {
              organizationId: input.organizationId,
              active: true,
              clerkId: { in: ids },
            },
            select: { id: true },
          }),
        pLimit(1)
      );
      await writeNotifications(
        tx,
        users.map(({ id }) => ({
          organizationId: input.organizationId,
          recipientId: id,
          threadId: occurrenceKey(
            NotificationType.IntegrationSyncFailure,
            input.eventKey
          ),
          type: NotificationType.IntegrationSyncFailure,
          source: NotificationSource.External,
          actorKind: NotificationActorKind.External,
          occurredAt: input.occurredAt,
          payload: {
            ...input.payload,
            settingsUrl: new URL(
              `/${organization.slug}${buildSettingsPanelRoute({ panel: SettingsPanelId.Plugins })}`,
              process.env.NEXT_PUBLIC_APP_URL ?? "https://app.closedloop.ai"
            ).toString(),
          },
        })),
        true
      );
    });
  },
};

function occurrenceKey(type: string, eventKey: string) {
  return `github-sync:${type}:${createHash("sha256").update(eventKey).digest("hex")}`;
}
