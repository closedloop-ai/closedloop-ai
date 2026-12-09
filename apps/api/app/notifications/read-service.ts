import { ArtifactType } from "@repo/api/src/types/artifact";
import {
  LEGACY_NOTIFICATION_TYPES,
  type NotificationType,
} from "@repo/api/src/types/notification";
import type {
  MyArtifactsPage,
  MyArtifactsQuery,
  NotificationListQuery,
  NotificationPage,
  NotificationRow,
  NotificationRowProject,
} from "@repo/api/src/types/notification-api";
import { Result, Status } from "@repo/api/src/types/result";
import {
  type Notification,
  Prisma,
  type TransactionClient,
  withDb,
} from "@repo/database";
import { log } from "@repo/observability/log";
import { readCloudBranchCanonicalPullRequests } from "@/app/branches/branch-canonical-pull-request-cloud";
import { sourceVisibleArtifactWhere } from "@/lib/github/source-access";
import { jsonValueSchema } from "@/lib/json-schema";
import {
  decodeNotificationCursor,
  encodeNotificationCursor,
  type NotificationScope,
  notificationPredicate,
} from "./query";
import { threadFactsByNotification } from "./thread-facts";

export const notificationReadService = {
  async list(
    scope: NotificationScope,
    query: NotificationListQuery
  ): Promise<Result<NotificationPage<NotificationRow>>> {
    const cursor = decodeNotificationCursor(query.cursor);
    if (cursor === null) {
      return Result.err(Status.BadRequest);
    }
    return await withDb.tx(
      async (tx) => {
        const rows = await tx.$queryRaw<
          Notification[]
        >(Prisma.sql`SELECT n.id, n.type, n.category, n.source,
        n.organization_id AS "organizationId", n.recipient_id AS "recipientId", n.artifact_id AS "artifactId", n.artifact_type AS "artifactType",
        n.external_ref AS "externalRef", n.project_id AS "projectId", n.thread_id AS "threadId", n.comment_id AS "commentId", n.actor_id AS "actorId", n.actor_kind AS "actorKind", n.payload,
        n.read_at AS "readAt", n.read_through_at AS "readThroughAt", n.archived_at AS "archivedAt", n.bookmarked_at AS "bookmarkedAt", n.created_at AS "createdAt", n.last_activity_at AS "lastActivityAt"
        FROM notifications n WHERE ${notificationPredicate(scope, query)}
        ${cursor ? Prisma.sql`AND (n.last_activity_at, n.id) < (${new Date(cursor.at)}, ${cursor.id}::uuid)` : Prisma.empty}
        ORDER BY ${query.archived ? Prisma.empty : Prisma.sql`n.archived_at ASC,`} n.last_activity_at DESC, n.id DESC LIMIT ${query.limit + 1}`);
        const page = rows.slice(0, query.limit);
        const last = page.at(-1);
        return Result.ok({
          items: await projectRows(tx, scope, page),
          nextCursor:
            rows.length > query.limit && last
              ? encodeNotificationCursor(last.lastActivityAt, last.id)
              : null,
        });
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead }
    );
  },
  get(
    scope: NotificationScope,
    id: string,
    type?: NotificationType[]
  ): Promise<NotificationRow | null> {
    return withDb.tx(
      async (tx) => {
        const row = await tx.notification.findFirst({
          where: {
            id,
            organizationId: scope.organizationId,
            recipientId: scope.userId,
            type: { in: [...(type ?? LEGACY_NOTIFICATION_TYPES)] },
          },
        });
        return row ? ((await projectRows(tx, scope, [row]))[0] ?? null) : null;
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead }
    );
  },
  async unreadCount(
    scope: NotificationScope,
    type?: NotificationType[]
  ): Promise<number> {
    const [row] = await withDb((db) =>
      db.$queryRaw<{ count: number }[]>(Prisma.sql`
        SELECT count(*)::int AS count
        FROM notifications n
        WHERE ${notificationPredicate(scope, { unread: true, type })}
          AND NOT EXISTS (
            SELECT 1
            FROM comment_threads t
            WHERE t.id::text = n.thread_id
              AND t.organization_id = n.organization_id
              AND t.status = 'RESOLVED'
          )
      `)
    );
    return row?.count ?? 0;
  },
  async myArtifacts(
    scope: NotificationScope,
    query: MyArtifactsQuery
  ): Promise<Result<MyArtifactsPage>> {
    const cursor = decodeNotificationCursor(query.cursor);
    if (cursor === null) {
      return Result.err(Status.BadRequest);
    }
    const rows = await withDb((db) =>
      db.artifact.findMany({
        where: {
          organizationId: scope.organizationId,
          assigneeId: scope.userId,
          ...(query.artifactType ? { type: query.artifactType } : {}),
          ...(query.projectId ? { projectId: query.projectId } : {}),
          ...(query.status ? { status: { in: query.status } } : {}),
          ...(cursor
            ? {
                OR: [
                  { updatedAt: { lt: new Date(cursor.at) } },
                  { updatedAt: new Date(cursor.at), id: { lt: cursor.id } },
                ],
              }
            : {}),
        },
        select: {
          id: true,
          type: true,
          name: true,
          slug: true,
          status: true,
          updatedAt: true,
          project: { select: { id: true, name: true } },
        },
        orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
        take: query.limit + 1,
      })
    );
    const last = rows[query.limit - 1];
    const statuses = await readMyArtifactStatuses(scope);
    const prNumbers = await withDb((db) =>
      branchPrNumbers(db, scope, rows.slice(0, query.limit))
    );
    return Result.ok({
      items: rows.slice(0, query.limit).map((row) => ({
        id: row.id,
        type: row.type,
        title: row.name,
        slug: row.slug,
        prNumber: prNumbers.get(row.id) ?? null,
        status: row.status,
        updatedAt: row.updatedAt.toISOString(),
        projectId: row.project?.id ?? null,
        project: row.project,
      })),
      nextCursor:
        rows.length > query.limit && last
          ? encodeNotificationCursor(last.updatedAt, last.id)
          : null,
      statuses,
    });
  },
  myArtifactStatuses(scope: NotificationScope): Promise<string[]> {
    return readMyArtifactStatuses(scope);
  },
};

async function readMyArtifactStatuses(
  scope: NotificationScope
): Promise<string[]> {
  const rows = await withDb((db) =>
    db.$queryRaw<{ status: string }[]>(Prisma.sql`
      SELECT DISTINCT status
      FROM artifacts
      WHERE organization_id = ${scope.organizationId}::uuid
        AND assignee_id = ${scope.userId}::uuid
      ORDER BY status ASC
    `)
  );
  return rows.map((row) => row.status);
}

async function projectRows(
  tx: TransactionClient,
  scope: NotificationScope,
  rows: Notification[]
): Promise<NotificationRow[]> {
  const artifactIds = rows.flatMap((row) =>
    row.artifactId ? [row.artifactId] : []
  );
  const actorIds = rows.flatMap((row) => (row.actorId ? [row.actorId] : []));
  const projectIds = rows.flatMap((row) =>
    row.artifactId === null && row.projectId ? [row.projectId] : []
  );
  const [artifacts, actors, projects] = await Promise.all([
    tx.artifact.findMany({
      where: {
        organizationId: scope.organizationId,
        id: { in: artifactIds },
        AND: [sourceVisibleArtifactWhere(scope.organizationId)],
      },
      select: {
        id: true,
        type: true,
        name: true,
        slug: true,
        project: { select: { id: true, name: true } },
      },
    }),
    tx.user.findMany({
      where: { organizationId: scope.organizationId, id: { in: actorIds } },
      select: { id: true, firstName: true, lastName: true },
    }),
    tx.project.findMany({
      where: { organizationId: scope.organizationId, id: { in: projectIds } },
      select: {
        id: true,
        name: true,
        teams: {
          select: { teamId: true },
          orderBy: [{ createdAt: "asc" }, { id: "asc" }],
          take: 1,
        },
      },
    }),
  ]);
  const threadFacts = await threadFactsByNotification(tx, scope, rows);
  const prNumbers = await branchPrNumbers(tx, scope, artifacts);
  const artifactById = new Map(artifacts.map((row) => [row.id, row]));
  const projectById = new Map(
    projects.map((row) => [
      row.id,
      { id: row.id, name: row.name, teamId: row.teams[0]?.teamId ?? null },
    ])
  );
  const actorById = new Map(
    actors.map((row) => [
      row.id,
      [row.firstName, row.lastName].filter(Boolean).join(" "),
    ])
  );
  return rows.map((row) => {
    const artifact = artifactById.get(row.artifactId ?? "");
    const actor = actorById.get(row.actorId ?? "") ?? null;
    const noLongerAccessible =
      row.artifactId !== null && artifact === undefined;
    const base = {
      id: row.id,
      type: row.type,
      category: row.category,
      reason: row.type,
      source: row.source,
      readAt: row.readAt?.toISOString() ?? null,
      ...readThroughField(row),
      archivedAt: row.archivedAt?.toISOString() ?? null,
      bookmarkedAt: row.bookmarkedAt?.toISOString() ?? null,
      createdAt: row.createdAt.toISOString(),
      lastActivityAt: row.lastActivityAt.toISOString(),
    };
    if (noLongerAccessible) {
      return {
        ...base,
        noLongerAccessible: true,
        artifact: null,
        threadId: null,
        commentId: null,
        actor: null,
        payload: null,
      };
    }
    const parsedPayload = jsonValueSchema.safeParse(row.payload);
    if (!parsedPayload.success) {
      log.error("notifications.read.invalid_payload", {
        notificationId: row.id,
        organizationId: scope.organizationId,
      });
    }
    return {
      ...base,
      noLongerAccessible: false,
      artifact: artifact
        ? {
            id: artifact.id,
            type: artifact.type,
            title: artifact.name,
            slug: artifact.slug,
            prNumber: prNumbers.get(artifact.id) ?? null,
            projectId: artifact.project?.id ?? null,
            project: artifact.project,
          }
        : null,
      threadId: row.threadId,
      commentId: row.commentId,
      actor: {
        id: row.actorId,
        kind: row.actorKind,
        name: actor,
      },
      payload: parsedPayload.success ? parsedPayload.data : null,
      ...projectField(row, projectById),
      ...threadFactFields(threadFacts.get(row.id)),
    };
  });
}

function projectField(
  row: Notification,
  projectById: ReadonlyMap<string, NotificationRowProject>
): { project?: NotificationRowProject } {
  const project =
    row.artifactId === null && row.projectId
      ? projectById.get(row.projectId)
      : undefined;
  return project ? { project } : {};
}

function readThroughField(row: Notification): { readThroughAt?: string } {
  return row.readThroughAt
    ? { readThroughAt: row.readThroughAt.toISOString() }
    : {};
}

function threadFactFields(
  facts: { replyCount: number; resolved: boolean } | undefined
): { replyCount?: number; threadResolved?: boolean } {
  return facts
    ? { replyCount: facts.replyCount, threadResolved: facts.resolved }
    : {};
}

type PullRequestReader = Pick<TransactionClient, "artifact">;

async function branchPrNumbers(
  db: PullRequestReader,
  scope: NotificationScope,
  artifacts: readonly { id: string; type: string }[]
): Promise<Map<string, number>> {
  const branchIds = artifacts.flatMap((artifact) =>
    artifact.type === ArtifactType.Branch ? [artifact.id] : []
  );
  const canonical = await readCloudBranchCanonicalPullRequests(
    db,
    scope.organizationId,
    branchIds
  );
  return new Map(
    [...canonical].map(([branchId, pullRequest]) => [
      branchId,
      pullRequest.number,
    ])
  );
}
