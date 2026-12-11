import {
  type ArtifactSubscriptionLevel,
  NOTIFICATION_POLICY,
} from "@repo/api/src/types/notification";
import type { NotificationPreferenceInput } from "@repo/api/src/types/notification-api";
import { Result, Status } from "@repo/api/src/types/result";
import { withDb } from "@repo/database";
import type { NotificationScope } from "./query";
import { setPreference } from "./service/preferences";
import {
  removeThreadSubscription,
  setArtifactSubscription,
} from "./service/subscriptions";

export const notificationSettingsService = {
  subscription(scope: NotificationScope, artifactId: string) {
    return withDb(async (db) => {
      const artifact = await db.artifact.findFirst({
        where: { id: artifactId, organizationId: scope.organizationId },
        select: { id: true },
      });
      if (!artifact) {
        return null;
      }
      const row = await db.artifactSubscription.findFirst({
        where: { ...scope, artifactId },
        select: { level: true },
      });
      return { level: row?.level ?? null };
    });
  },
  subscribe(
    scope: NotificationScope,
    artifactId: string,
    level: ArtifactSubscriptionLevel
  ) {
    return withDb.tx(async (tx) => {
      const artifact = await tx.artifact.findFirst({
        where: { id: artifactId, organizationId: scope.organizationId },
        select: { id: true },
      });
      if (!artifact) {
        return Result.err(Status.NotFound);
      }
      await setArtifactSubscription(tx, { ...scope, artifactId, level });
      return Result.ok({ level });
    });
  },
  unsubscribeThread(scope: NotificationScope, threadId: string) {
    return withDb.tx(async (tx) => {
      await removeThreadSubscription(tx, { ...scope, threadId });
      return Result.ok(undefined);
    });
  },
  preferences(scope: NotificationScope, projectId?: string) {
    return withDb((db) =>
      db.notificationPreference.findMany({
        where: { ...scope, scopeId: projectId ?? null },
        select: { type: true, enabled: true, scopeType: true, scopeId: true },
      })
    );
  },
  setPreference(scope: NotificationScope, input: NotificationPreferenceInput) {
    return withDb.tx(async (tx) => {
      if (
        input.projectId &&
        !(await tx.project.findFirst({
          where: { id: input.projectId, organizationId: scope.organizationId },
          select: { id: true },
        }))
      ) {
        return Result.err(Status.NotFound);
      }
      if (!NOTIFICATION_POLICY[input.type].canDisable) {
        return Result.ok({ type: input.type, enabled: true, ignored: true });
      }
      await setPreference(tx, { ...scope, ...input });
      return Result.ok({
        type: input.type,
        enabled: input.enabled,
        ignored: false,
      });
    });
  },
};
