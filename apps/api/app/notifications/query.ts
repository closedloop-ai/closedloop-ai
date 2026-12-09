import {
  LEGACY_NOTIFICATION_TYPES,
  NotificationType,
} from "@repo/api/src/types/notification";
import {
  type NotificationFilters,
  NotificationPreset,
  notificationCursorSchema,
} from "@repo/api/src/types/notification-api";
import { Prisma } from "@repo/database";

export type NotificationScope = { organizationId: string; userId: string };

export function notificationPredicate(
  scope: NotificationScope,
  filters: NotificationFilters
): Prisma.Sql {
  const clauses = [
    Prisma.sql`n.organization_id = ${scope.organizationId}::uuid`,
    Prisma.sql`n.recipient_id = ${scope.userId}::uuid`,
  ];
  clauses.push(
    filters.archived
      ? Prisma.sql`n.archived_at IS NOT NULL`
      : Prisma.sql`n.archived_at IS NULL`
  );
  if (filters.unread !== undefined) {
    clauses.push(
      filters.unread
        ? Prisma.sql`n.read_at IS NULL`
        : Prisma.sql`n.read_at IS NOT NULL`
    );
  }
  if (filters.bookmarked !== undefined) {
    clauses.push(
      filters.bookmarked
        ? Prisma.sql`n.bookmarked_at IS NOT NULL`
        : Prisma.sql`n.bookmarked_at IS NULL`
    );
  }
  if (filters.category) {
    clauses.push(
      Prisma.sql`n.category IN (${castedList(filters.category, "NotificationCategory")})`
    );
  }
  clauses.push(
    Prisma.sql`n.type IN (${castedList(filters.type ?? LEGACY_NOTIFICATION_TYPES, "NotificationType")})`
  );
  if (filters.projectId) {
    const projectIds = castedList(filters.projectId, "uuid");
    clauses.push(
      Prisma.sql`((n.artifact_id IS NULL AND n.project_id IN (${projectIds})) OR EXISTS (SELECT 1 FROM artifacts a WHERE a.id = n.artifact_id AND a.organization_id = ${scope.organizationId}::uuid AND a.project_id IN (${projectIds})))`
    );
  }
  if (filters.artifactType) {
    const artifactTypes = castedList(filters.artifactType, "ArtifactType");
    clauses.push(
      Prisma.sql`((n.artifact_id IS NULL AND n.artifact_type IN (${artifactTypes})) OR EXISTS (SELECT 1 FROM artifacts a WHERE a.id = n.artifact_id AND a.organization_id = ${scope.organizationId}::uuid AND a.type IN (${artifactTypes})))`
    );
  }
  if (filters.preset === NotificationPreset.DirectMentions) {
    clauses.push(
      Prisma.sql`n.type = ${NotificationType.Mention}::"NotificationType"`
    );
  }
  if (filters.preset === NotificationPreset.OwnedByMe) {
    clauses.push(
      Prisma.sql`EXISTS (SELECT 1 FROM artifacts a WHERE a.id = n.artifact_id AND a.organization_id = ${scope.organizationId}::uuid AND a.assignee_id = ${scope.userId}::uuid)`
    );
  }
  if (filters.from) {
    const authors = castedList(filters.from, "uuid");
    clauses.push(
      Prisma.sql`(((n.thread_id IS NULL OR n.thread_id LIKE 'doc:%' OR n.thread_id LIKE 'github-sync:%') AND n.actor_id IN (${authors}) AND (n.artifact_id IS NULL OR EXISTS (SELECT 1 FROM artifacts a WHERE a.id = n.artifact_id AND a.organization_id = ${scope.organizationId}::uuid))) OR EXISTS (SELECT 1 FROM comments c JOIN comment_threads t ON t.id = c.thread_id WHERE c.thread_id = CASE WHEN n.thread_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN n.thread_id::uuid END AND c.author_id IN (${authors}) AND c.deleted_at IS NULL AND t.organization_id = ${scope.organizationId}::uuid))`
    );
  }
  return Prisma.join(clauses, " AND ");
}

export function decodeNotificationCursor(value: string | undefined) {
  if (!value) {
    return undefined;
  }
  try {
    const parsed = notificationCursorSchema.safeParse(
      JSON.parse(Buffer.from(value, "base64url").toString("utf8"))
    );
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export function encodeNotificationCursor(at: Date, id: string): string {
  return Buffer.from(JSON.stringify({ at: at.toISOString(), id })).toString(
    "base64url"
  );
}

function castedList(values: readonly string[], sqlType: string): Prisma.Sql {
  return Prisma.join(
    values.map((value) => Prisma.sql`${value}::${Prisma.raw(`"${sqlType}"`)}`)
  );
}
