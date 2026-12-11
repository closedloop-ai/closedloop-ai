import {
  NOTIFICATION_POLICY,
  type NotificationActorKind,
  NotificationCategory,
  type NotificationSource,
  NotificationType,
} from "@repo/api/src/types/notification";
import { Result } from "@repo/api/src/types/result";
import {
  type ArtifactType,
  Prisma,
  type TransactionClient,
  withDb,
} from "@repo/database";
import { InboxChangeKind } from "@repo/realtime-contract/signals";
import { v7 } from "uuid";
import { chunksOf } from "@/lib/chunks-of";
import { mapWithDbConcurrency } from "@/lib/db-fanout";
import { notificationsWritten } from "./written";

export type NotificationWrite = {
  organizationId: string;
  recipientId: string;
  type: NotificationType;
  source: NotificationSource;
  artifactId?: string | null;
  artifactType?: ArtifactType | null;
  projectId?: string | null;
  threadId?: string | null;
  commentId?: string | null;
  actorId?: string | null;
  actorKind: NotificationActorKind;
  payload?: Prisma.InputJsonObject;
  occurredAt?: Date;
};

export function runNotificationWrite(
  write: (tx: TransactionClient) => Promise<void>
): Promise<Result<void>> {
  return runNotificationWriteBatch([write]);
}

export async function writeNotification(
  tx: TransactionClient,
  input: NotificationWrite,
  once = false
): Promise<void> {
  await writeNotifications(tx, [input], once);
}

export async function writeNotifications(
  tx: TransactionClient,
  inputs: readonly NotificationWrite[],
  once = false
): Promise<void> {
  for (const batch of chunksOf(inputs, 1000)) {
    await writeBatch(tx, batch, once);
  }
}

async function writeBatch(
  tx: TransactionClient,
  inputs: readonly NotificationWrite[],
  once: boolean
): Promise<void> {
  const conflict = once
    ? Prisma.sql`DO NOTHING`
    : Prisma.sql`DO UPDATE SET
    type = CASE
      WHEN notifications.type = ${NotificationType.Mention}::"NotificationType" OR EXCLUDED.type = ${NotificationType.Mention}::"NotificationType" THEN ${NotificationType.Mention}::"NotificationType"
      WHEN notifications.type = ${NotificationType.SubscribedArtifactComment}::"NotificationType" OR EXCLUDED.type = ${NotificationType.SubscribedArtifactComment}::"NotificationType" THEN ${NotificationType.SubscribedArtifactComment}::"NotificationType"
      ELSE EXCLUDED.type END,
    category = CASE WHEN notifications.type = ${NotificationType.Mention}::"NotificationType" OR EXCLUDED.type = ${NotificationType.Mention}::"NotificationType" THEN ${NotificationCategory.Direct}::"NotificationCategory" ELSE EXCLUDED.category END,
    read_at = NULL, archived_at = NULL,
    comment_id = CASE WHEN EXCLUDED.last_activity_at >= notifications.last_activity_at THEN EXCLUDED.comment_id ELSE notifications.comment_id END,
    actor_id = CASE WHEN EXCLUDED.last_activity_at >= notifications.last_activity_at THEN EXCLUDED.actor_id ELSE notifications.actor_id END,
    actor_kind = CASE WHEN EXCLUDED.last_activity_at >= notifications.last_activity_at THEN EXCLUDED.actor_kind ELSE notifications.actor_kind END,
    source = CASE WHEN EXCLUDED.last_activity_at >= notifications.last_activity_at THEN EXCLUDED.source ELSE notifications.source END,
    payload = (CASE WHEN EXCLUDED.last_activity_at >= notifications.last_activity_at
      THEN COALESCE(notifications.payload, '{}'::jsonb) || COALESCE(EXCLUDED.payload, '{}'::jsonb)
      ELSE COALESCE(EXCLUDED.payload, '{}'::jsonb) || COALESCE(notifications.payload, '{}'::jsonb) END)
      || CASE WHEN notifications.payload ? 'latestMentionedAt' OR EXCLUDED.payload ? 'latestMentionedAt'
        THEN jsonb_build_object('latestMentionedAt', GREATEST(notifications.payload->>'latestMentionedAt', EXCLUDED.payload->>'latestMentionedAt')) ELSE '{}'::jsonb END,
    last_activity_at = GREATEST(notifications.last_activity_at, EXCLUDED.last_activity_at)
    WHERE notifications.organization_id = EXCLUDED.organization_id
      AND (
        notifications.type = ${NotificationType.Mention}::"NotificationType"
        OR EXCLUDED.type = ${NotificationType.Mention}::"NotificationType"
        OR COALESCE((
          SELECT preference.enabled FROM notification_preferences AS preference
          WHERE preference.organization_id = EXCLUDED.organization_id
            AND preference.user_id = EXCLUDED.recipient_id
            AND preference.type = CASE
              WHEN notifications.type = ${NotificationType.SubscribedArtifactComment}::"NotificationType" OR EXCLUDED.type = ${NotificationType.SubscribedArtifactComment}::"NotificationType"
                THEN ${NotificationType.SubscribedArtifactComment}::"NotificationType"
              ELSE EXCLUDED.type END
            AND (preference.scope_id IS NULL OR preference.scope_id = EXCLUDED.project_id)
          ORDER BY preference.scope_id NULLS LAST LIMIT 1
        ), true)
      )`;
  const values = inputs.map(notificationValues);
  const rows = await tx.$queryRaw<
    {
      id: string;
      organizationId: string;
      recipientId: string;
      created: boolean;
    }[]
  >(Prisma.sql`
    INSERT INTO notifications (id, organization_id, recipient_id, type, category, source,
      artifact_id, artifact_type, project_id, thread_id, comment_id, actor_id, actor_kind, payload, created_at, last_activity_at)
    VALUES ${Prisma.join(values)}
    ON CONFLICT (recipient_id, thread_id) ${conflict}
    RETURNING id, organization_id AS "organizationId", recipient_id AS "recipientId", (xmax = 0) AS created
  `);
  await notificationsWritten(
    tx,
    rows.map((row) => ({
      organizationId: row.organizationId,
      recipientId: row.recipientId,
      notificationId: row.id,
      change: row.created ? InboxChangeKind.Created : InboxChangeKind.Revived,
    }))
  );
}

function notificationValues(input: NotificationWrite) {
  const occurredAt = input.occurredAt ?? new Date();
  return Prisma.sql`(${v7()}::uuid, ${input.organizationId}::uuid, ${input.recipientId}::uuid,
    ${input.type}::"NotificationType", ${NOTIFICATION_POLICY[input.type].category}::"NotificationCategory",
    ${input.source}::"NotificationSource", ${input.artifactId ?? null}::uuid,
    ${input.artifactType ?? null}::"ArtifactType", ${input.projectId ?? null}::uuid,
    ${input.threadId ?? null}, ${input.commentId ?? null}::uuid, ${input.actorId ?? null}::uuid,
    ${input.actorKind}::"NotificationActorKind", ${JSON.stringify(input.payload ?? {})}::jsonb, ${occurredAt}, ${occurredAt})`;
}

export async function runNotificationWriteBatch(
  writes: readonly ((tx: TransactionClient) => Promise<void>)[]
): Promise<Result<void>> {
  if (writes.length === 0) {
    return Result.ok(undefined);
  }
  const failures: unknown[] = [];
  await mapWithDbConcurrency(writes, async (write) => {
    try {
      await withDb.tx(write);
    } catch (error) {
      failures.push(error);
    }
  });
  if (failures.length > 0) {
    throw failures[0];
  }
  return Result.ok(undefined);
}
