import {
  type Notification,
  Prisma,
  type TransactionClient,
} from "@repo/database";
import type { NotificationScope } from "./query";

export type NotificationThreadFacts = {
  replyCount: number;
  resolved: boolean;
};

const THREAD_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function threadFactsByNotification(
  tx: Pick<TransactionClient, "$queryRaw">,
  scope: NotificationScope,
  rows: readonly Pick<Notification, "id" | "threadId" | "readThroughAt">[]
): Promise<Map<string, NotificationThreadFacts>> {
  const threaded = rows.flatMap((row) =>
    row.threadId && THREAD_ID_PATTERN.test(row.threadId)
      ? [{ ...row, threadId: row.threadId }]
      : []
  );
  if (threaded.length === 0) {
    return new Map();
  }
  const facts = await tx.$queryRaw<
    { notificationId: string; replyCount: number; resolved: boolean }[]
  >(Prisma.sql`
    WITH input AS (
      SELECT *
      FROM unnest(
        ${threaded.map((row) => row.id)}::uuid[],
        ${threaded.map((row) => row.threadId)}::uuid[],
        ${threaded.map((row) => row.readThroughAt)}::timestamptz[]
      ) AS i(notification_id, thread_id, since)
    ),
    threads AS (
      SELECT t.id, t.status
      FROM comment_threads t
      WHERE t.organization_id = ${scope.organizationId}::uuid
        AND t.id IN (SELECT thread_id FROM input)
    ),
    replies AS (
      SELECT c.id, c.thread_id, c.author_id, c.created_at,
        row_number() OVER (PARTITION BY c.thread_id ORDER BY c.created_at, c.id) AS position
      FROM comments c
      JOIN threads t ON t.id = c.thread_id
      WHERE c.deleted_at IS NULL
    )
    SELECT i.notification_id AS "notificationId",
      (t.status = 'RESOLVED') AS resolved,
      (count(r.id) FILTER (
        WHERE r.position > 1
          AND r.author_id <> ${scope.userId}::uuid
          AND (i.since IS NULL OR r.created_at > i.since)
          AND NOT EXISTS (
            SELECT 1
            FROM github_comment_projections p
            JOIN external_comment_authors a ON a.id = p.external_author_id
            JOIN github_user_connections g
              ON g.organization_id = a.organization_id
              AND (
                g.github_user_id = a.provider_user_id
                OR (a.provider_user_id LIKE 'node:%' AND g.github_node_id = a.provider_node_id)
              )
            WHERE p.comment_id = r.id
              AND a.organization_id = ${scope.organizationId}::uuid
              AND a.provider = 'GITHUB'
              AND g.user_id = ${scope.userId}::uuid
              AND g.revoked_at IS NULL
          )
      ))::int AS "replyCount"
    FROM input i
    JOIN threads t ON t.id = i.thread_id
    LEFT JOIN replies r ON r.thread_id = i.thread_id
    GROUP BY i.notification_id, t.status
  `);
  return new Map(
    facts.map((fact) => [
      fact.notificationId,
      { replyCount: fact.replyCount, resolved: fact.resolved },
    ])
  );
}
