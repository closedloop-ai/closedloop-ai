import {
  ArtifactActivityAction,
  type ArtifactActivityAction as ArtifactActivityActionValue,
  ArtifactActivityActorType,
} from "@repo/api/src/types/artifact-activity";
import {
  type ActivityFeedActor,
  ActivityFeedActorKind,
  ActivityFeedItemSource,
  ARTIFACT_ACTIVITY_FEED_DEFAULT_LIMIT,
  ARTIFACT_ACTIVITY_FEED_MAX_LIMIT,
  type ArtifactActivityFeedItem,
  type ArtifactActivityFeedResult,
} from "@repo/api/src/types/artifact-activity-feed";
import type { CommentSurface } from "@repo/api/src/types/comment";
import { mentionMatchDisplayName } from "@repo/collaboration/shared/mention-matching";
import { LinkType, withDb } from "@repo/database";
import { storedThreadSurface } from "@/app/comments/service/stored-thread-surface";
import { isUuid } from "@/lib/is-uuid";
import { decodeTimeIdCursor, encodeTimeIdCursor } from "@/lib/time-id-cursor";
import {
  compareDesc,
  decodeCursor,
  encodeCursor,
  FeedIdPrefix,
  type FeedQueryContext,
  isAfterCursor,
  keysetCreatedAtFragment,
} from "./artifact-activity-feed-keyset";
import { fromJsonColumn } from "./artifact-activity-service";
import { commentThreadActivityActor } from "./comment-thread-activity-actor";

function actorKindFromStore(
  actorType: string,
  excludeUnknownActorType = false
): ActivityFeedActor["kind"] | null {
  if (actorType === ArtifactActivityActorType.Agent) {
    return ActivityFeedActorKind.Agent;
  }
  if (actorType === ArtifactActivityActorType.System) {
    return ActivityFeedActorKind.System;
  }
  if (actorType === ArtifactActivityActorType.User) {
    return ActivityFeedActorKind.Human;
  }
  if (excludeUnknownActorType) {
    return null;
  }
  return ActivityFeedActorKind.Human;
}

async function projectCommentThreads(
  ctx: FeedQueryContext
): Promise<ArtifactActivityFeedItem[]> {
  const rows = await withDb((db) =>
    db.commentThread.findMany({
      where: {
        organizationId: ctx.organizationId,
        artifactId: ctx.artifactId,
        comments: { some: { deletedAt: null } },
        AND: [keysetCreatedAtFragment(ctx.cursor, FeedIdPrefix.Comment)],
      },
      select: {
        id: true,
        createdById: true,
        source: true,
        status: true,
        metadata: true,
        createdAt: true,
        comments: {
          where: { deletedAt: null },
          orderBy: [{ createdAt: "asc" }, { id: "asc" }],
          take: 1,
          select: {
            authorId: true,
            githubProjection: {
              select: {
                externalAuthor: {
                  where: { organizationId: ctx.organizationId },
                  select: {
                    providerDetail: true,
                    providerLogin: true,
                    displayName: true,
                  },
                },
              },
            },
          },
        },
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: ctx.take,
    })
  );
  return rows.map((row) => ({
    id: `${FeedIdPrefix.Comment}:${row.id}`,
    source: ActivityFeedItemSource.Comment,
    action: null,
    actor: commentThreadActivityActor(row),
    before: null,
    after: null,
    payload: {
      threadId: row.id,
      status: row.status,
      source: row.source,
      ...commentThreadSurfacePayload(row),
    },
    createdAt: row.createdAt,
  }));
}

type EventActionFilter =
  | {
      actions: readonly ArtifactActivityActionValue[];
      excludeUnknownActorType?: boolean;
      excludeActions?: never;
    }
  | {
      excludeActions: readonly ArtifactActivityActionValue[];
      actions?: never;
      excludeUnknownActorType?: never;
    };

async function projectEvents(
  ctx: FeedQueryContext,
  filter: EventActionFilter
): Promise<ArtifactActivityFeedItem[]> {
  const { actions, excludeActions, excludeUnknownActorType = false } = filter;
  const rows = await withDb(async (db) => {
    const pages = await Promise.all(
      (actions ?? [undefined]).map((action) =>
        db.artifactActivityEvent.findMany({
          where: {
            organizationId: ctx.organizationId,
            artifactId: ctx.artifactId,
            ...(action ? { action } : {}),
            ...(excludeActions
              ? { action: { notIn: [...excludeActions] } }
              : {}),
            ...(excludeUnknownActorType
              ? { actorType: { in: Object.values(ArtifactActivityActorType) } }
              : {}),
            AND: [keysetCreatedAtFragment(ctx.cursor, FeedIdPrefix.Event)],
          },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          take: ctx.take,
          select: {
            id: true,
            action: true,
            actorType: true,
            actorId: true,
            before: true,
            after: true,
            createdAt: true,
          },
        })
      )
    );
    return pages.flat();
  });
  return rows.flatMap((row) => {
    const kind = actorKindFromStore(row.actorType, excludeUnknownActorType);
    if (!kind) {
      return [];
    }
    return [
      {
        id: `${FeedIdPrefix.Event}:${row.id}`,
        source: ActivityFeedItemSource.Event,
        action: row.action,
        actor: { kind, id: row.actorId },
        before: fromJsonColumn(row.before),
        after: fromJsonColumn(row.after),
        payload: null,
        createdAt: row.createdAt,
      },
    ];
  });
}

async function projectVersions(
  ctx: FeedQueryContext
): Promise<ArtifactActivityFeedItem[]> {
  const rows = await withDb((db) =>
    db.documentVersion.findMany({
      where: {
        documentId: ctx.artifactId,
        documentDetail: { artifact: { organizationId: ctx.organizationId } },
        AND: [keysetCreatedAtFragment(ctx.cursor, FeedIdPrefix.Version)],
      },
      select: { id: true, version: true, createdById: true, createdAt: true },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: ctx.take,
    })
  );
  return rows.map((row) => ({
    id: `${FeedIdPrefix.Version}:${row.id}`,
    source: ActivityFeedItemSource.VersionCreated,
    action: null,
    actor: {
      kind: row.createdById
        ? ActivityFeedActorKind.Human
        : ActivityFeedActorKind.System,
      id: row.createdById,
    },
    before: null,
    after: null,
    payload: { version: row.version },
    createdAt: row.createdAt,
  }));
}

async function projectDerivations(
  ctx: FeedQueryContext
): Promise<ArtifactActivityFeedItem[]> {
  const rows = await withDb((db) =>
    db.artifactLink.findMany({
      where: {
        organizationId: ctx.organizationId,
        linkType: LinkType.PRODUCES,
        OR: [{ sourceId: ctx.artifactId }, { targetId: ctx.artifactId }],
        AND: [keysetCreatedAtFragment(ctx.cursor, FeedIdPrefix.Derivation)],
      },
      select: {
        id: true,
        sourceId: true,
        targetId: true,
        createdAt: true,
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: ctx.take,
    })
  );
  return rows.map((row) => {
    const outgoing = row.sourceId === ctx.artifactId;
    return {
      id: `${FeedIdPrefix.Derivation}:${row.id}`,
      source: ActivityFeedItemSource.Derivation,
      action: null,
      actor: { kind: ActivityFeedActorKind.System, id: null },
      before: null,
      after: null,
      payload: {
        direction: outgoing ? "produced" : "produced_from",
        relatedArtifactId: outgoing ? row.targetId : row.sourceId,
      },
      createdAt: row.createdAt,
    } satisfies ArtifactActivityFeedItem;
  });
}

export type ListActivityFeedInput = {
  organizationId: string;
  artifactId: string;
  cursor?: string | null;
  limit?: number;
};

type FeedProjector = (
  context: FeedQueryContext
) => Promise<ArtifactActivityFeedItem[]>;

const V1_EDIT_ACTIONS = [
  ArtifactActivityAction.StatusChange,
  ArtifactActivityAction.FieldChange,
  ArtifactActivityAction.Assignment,
] as const;

function projectV1EditEvents(
  context: FeedQueryContext
): Promise<ArtifactActivityFeedItem[]> {
  return projectEvents(context, {
    actions: V1_EDIT_ACTIONS,
    excludeUnknownActorType: true,
  });
}

function projectDocumentEvents(
  context: FeedQueryContext
): Promise<ArtifactActivityFeedItem[]> {
  return projectEvents(context, {
    excludeActions: [ArtifactActivityAction.Creation],
  });
}

async function listFeed(
  input: ListActivityFeedInput,
  projectors: readonly FeedProjector[]
): Promise<ArtifactActivityFeedResult> {
  if (!(input.organizationId && input.artifactId)) {
    throw new Error("organizationId and artifactId are required");
  }

  const limit = Math.min(
    Math.max(1, input.limit ?? ARTIFACT_ACTIVITY_FEED_DEFAULT_LIMIT),
    ARTIFACT_ACTIVITY_FEED_MAX_LIMIT
  );
  const cursor = decodeCursor(input.cursor);
  const context: FeedQueryContext = {
    organizationId: input.organizationId,
    artifactId: input.artifactId,
    cursor,
    take: limit + 1,
  };

  const sourcePages = await Promise.all(
    projectors.map((projector) => projector(context))
  );
  let merged = sourcePages.flat().sort(compareDesc);

  if (cursor) {
    merged = merged.filter((item) => isAfterCursor(item, cursor));
  }

  const hasMore = merged.length > limit;
  const items = hasMore ? merged.slice(0, limit) : merged;
  const lastItem = items.at(-1);
  const nextCursor = hasMore && lastItem ? encodeCursor(lastItem) : null;

  return { items, nextCursor };
}

const DOCUMENT_PROJECTORS: readonly FeedProjector[] = [
  projectCreation,
  projectDocumentEvents,
  projectVersions,
  projectDerivations,
];

function listActivityFeedWithComments(
  input: ListActivityFeedInput
): Promise<ArtifactActivityFeedResult> {
  return listFeed(input, [...DOCUMENT_PROJECTORS, projectCommentThreads]);
}

function listStoredEventActivityFeed(
  input: ListActivityFeedInput
): Promise<ArtifactActivityFeedResult> {
  return listFeed(input, [projectV1EditEvents, projectCommentThreads]);
}

export function isValidStoredEventCursor(cursor: string): boolean {
  const prefixes = [`${FeedIdPrefix.Event}:`, `${FeedIdPrefix.Comment}:`];
  const decoded = decodeTimeIdCursor(cursor, (id) => {
    const prefix = prefixes.find((candidate) => id.startsWith(candidate));
    if (!prefix) {
      return false;
    }
    const rowId = id.slice(prefix.length);
    return isUuid(rowId) && rowId === rowId.toLowerCase();
  });
  return (
    decoded !== null && encodeTimeIdCursor(decoded.ms, decoded.id) === cursor
  );
}

export const artifactActivityFeedService = {
  listActivityFeedWithComments,
  listStoredEventActivityFeed,
};

async function projectCreation(
  ctx: FeedQueryContext
): Promise<ArtifactActivityFeedItem[]> {
  const artifact = await withDb((db) =>
    db.artifact.findFirst({
      where: { id: ctx.artifactId, organizationId: ctx.organizationId },
      select: {
        createdAt: true,
        createdById: true,
        createdBy: { select: { firstName: true, lastName: true, email: true } },
        activityEvents: {
          where: {
            organizationId: ctx.organizationId,
            action: ArtifactActivityAction.Creation,
          },
          orderBy: [{ createdAt: "asc" }, { id: "asc" }],
          take: 1,
          select: { actorType: true, actorId: true, after: true },
        },
      },
    })
  );
  if (!artifact) {
    return [];
  }
  const stored = artifact.activityEvents.at(0);
  const actorId = stored ? stored.actorId : artifact.createdById;
  const creatorName =
    artifact.createdBy && actorId === artifact.createdById
      ? mentionMatchDisplayName(artifact.createdBy)
      : "";
  const named = creatorName ? { externalName: creatorName } : {};
  const item: ArtifactActivityFeedItem = {
    id: `${FeedIdPrefix.Creation}:${ctx.artifactId}`,
    source: ActivityFeedItemSource.Event,
    action: ArtifactActivityAction.Creation,
    actor: stored
      ? {
          kind:
            actorKindFromStore(stored.actorType) ?? ActivityFeedActorKind.Human,
          id: actorId,
          ...named,
        }
      : {
          kind: actorId
            ? ActivityFeedActorKind.Human
            : ActivityFeedActorKind.System,
          id: actorId,
          ...named,
        },
    before: null,
    after: stored ? fromJsonColumn(stored.after) : null,
    payload: null,
    createdAt: artifact.createdAt,
  };
  return ctx.cursor && !isAfterCursor(item, ctx.cursor) ? [] : [item];
}

function commentThreadSurfacePayload(
  thread: Parameters<typeof storedThreadSurface>[0]
): { surface: CommentSurface } | Record<string, never> {
  const surface = storedThreadSurface(thread);
  return surface ? { surface } : {};
}
