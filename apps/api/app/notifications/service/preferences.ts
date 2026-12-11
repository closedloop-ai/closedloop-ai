import {
  NOTIFICATION_POLICY,
  NotificationPreferenceScope,
  type NotificationType,
} from "@repo/api/src/types/notification";
import { Result, Status } from "@repo/api/src/types/result";
import { Prisma, type TransactionClient } from "@repo/database";
import { v7 } from "uuid";

export type PreferenceInput = {
  organizationId: string;
  userId: string;
  type: NotificationType;
  enabled: boolean;
  projectId?: string;
};

export function isNotificationEnabled(
  preferences: readonly {
    userId: string;
    type: NotificationType;
    scopeId: string | null;
    enabled: boolean;
  }[],
  userId: string,
  type: NotificationType,
  projectId?: string | null
): boolean {
  if (!NOTIFICATION_POLICY[type].canDisable) {
    return true;
  }
  const matching = preferences.filter(
    (row) => row.userId === userId && row.type === type
  );
  const project = projectId
    ? matching.find((row) => row.scopeId === projectId)
    : undefined;
  return (
    project?.enabled ??
    matching.find((row) => row.scopeId === null)?.enabled ??
    true
  );
}

export async function setPreference(
  tx: TransactionClient,
  input: PreferenceInput
): Promise<Result<void>> {
  if (!NOTIFICATION_POLICY[input.type].canDisable) {
    return Result.err(Status.BadRequest);
  }
  const user = await tx.user.findFirst({
    where: { id: input.userId, organizationId: input.organizationId },
    select: { id: true },
  });
  if (!user) {
    return Result.err(Status.NotFound);
  }
  if (
    input.projectId &&
    !(await tx.project.findFirst({
      where: { id: input.projectId, organizationId: input.organizationId },
      select: { id: true },
    }))
  ) {
    return Result.err(Status.NotFound);
  }
  const conflict = input.projectId
    ? Prisma.sql`(user_id, type, scope_id) WHERE scope_id IS NOT NULL`
    : Prisma.sql`(user_id, type) WHERE scope_id IS NULL`;
  await tx.$executeRaw(Prisma.sql`INSERT INTO notification_preferences
    (id, organization_id, user_id, type, enabled, scope_type, scope_id)
    VALUES (${v7()}::uuid, ${input.organizationId}::uuid, ${input.userId}::uuid, ${input.type}::"NotificationType", ${input.enabled},
      ${input.projectId ? NotificationPreferenceScope.Project : NotificationPreferenceScope.User}::"NotificationPreferenceScope", ${input.projectId ?? null}::uuid)
    ON CONFLICT ${conflict} DO UPDATE SET enabled = EXCLUDED.enabled
    WHERE notification_preferences.organization_id = EXCLUDED.organization_id`);
  return Result.ok(undefined);
}
