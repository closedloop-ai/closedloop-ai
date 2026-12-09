import type { ArtifactType } from "@repo/api/src/types/artifact";
import { NotificationType } from "@repo/api/src/types/notification";
import {
  type NotificationRow,
  type NotificationRowProject,
  ownershipChangePayloadSchema,
} from "@repo/api/src/types/notification-api";
import {
  getNotificationEntityPath,
  NotificationEntityKind,
} from "@repo/api/src/types/notification-routes";
import { z } from "zod";
import { artifactIdentifier } from "./artifact-identifier";
import type { InboxCopy } from "./inbox-copy";

const commentThreadIdSchema = z.uuid();
const snippetPayloadSchema = z.object({ snippet: z.string() });

export type InboxRowViewModel = {
  id: string;
  noLongerAccessible: boolean;
  type: NotificationType;
  reasonLabel: string;
  actorName: string | null;
  artifactTitle: string | null;
  artifactSlug: string | null;
  replyCount: number | null;
  threadResolved: boolean;
  projectName: string | null;
  snippet: string | null;
  unread: boolean;
  readThroughAt: string | null;
  archived: boolean;
  bookmarked: boolean;
  createdAt: string;
  lastActivityAt: string;
  artifactId: string | null;
  artifactType: ArtifactType | null;
  projectRoute: string | null;
  threadId: string | null;
  commentId?: string;
};

export type InboxPeople = {
  namesById: ReadonlyMap<string, string>;
  viewerId: string | null;
};

const NO_PEOPLE: InboxPeople = { namesById: new Map(), viewerId: null };

export function toInboxRowViewModel(
  row: NotificationRow,
  copy: Pick<InboxCopy, "reasons" | "ownership">,
  people: InboxPeople = NO_PEOPLE
): InboxRowViewModel {
  const snippet = snippetPayloadSchema.safeParse(row.payload);
  return {
    id: row.id,
    noLongerAccessible: row.noLongerAccessible,
    type: row.reason,
    reasonLabel: copy.reasons[row.reason],
    actorName: row.actor?.name ?? null,
    artifactTitle: row.artifact?.title ?? rowProject(row)?.name ?? null,
    artifactSlug: row.artifact ? artifactIdentifier(row.artifact) : null,
    replyCount: row.noLongerAccessible ? null : (row.replyCount ?? null),
    threadResolved: !row.noLongerAccessible && row.threadResolved === true,
    projectName: row.artifact?.project?.name ?? null,
    snippet:
      snippet.success && snippet.data.snippet !== ""
        ? snippet.data.snippet
        : ownershipLine(row, copy, people),
    unread: row.readAt === null,
    readThroughAt: row.readThroughAt ?? null,
    archived: row.archivedAt !== null,
    bookmarked: row.bookmarkedAt !== null,
    createdAt: row.createdAt,
    lastActivityAt: row.lastActivityAt,
    artifactId: row.artifact?.id ?? null,
    artifactType: row.artifact?.type ?? null,
    projectRoute: projectRoute(rowProject(row)),
    threadId: commentThreadId(row.threadId),
    ...(row.commentId ? { commentId: row.commentId } : {}),
  };
}

function rowProject(row: NotificationRow): NotificationRowProject | null {
  return row.noLongerAccessible ? null : (row.project ?? null);
}

function projectRoute(project: NotificationRowProject | null): string | null {
  return project?.teamId
    ? getNotificationEntityPath({
        kind: NotificationEntityKind.Project,
        teamId: project.teamId,
        projectId: project.id,
      })
    : null;
}

function commentThreadId(threadId: string | null): string | null {
  return threadId !== null && commentThreadIdSchema.safeParse(threadId).success
    ? threadId
    : null;
}

function ownershipLine(
  row: NotificationRow,
  copy: Pick<InboxCopy, "ownership">,
  people: InboxPeople
): string | null {
  if (
    row.noLongerAccessible ||
    row.reason !== NotificationType.OwnershipChange
  ) {
    return null;
  }
  const change = ownershipChangePayloadSchema.safeParse(row.payload);
  if (!change.success) {
    return null;
  }
  if (change.data.created) {
    return copy.ownership.assignedToYou;
  }
  const from = change.data.previousOwnerId
    ? people.namesById.get(change.data.previousOwnerId)
    : undefined;
  const to = people.viewerId
    ? people.namesById.get(people.viewerId)
    : undefined;
  return from && to ? copy.ownership.reassigned(from, to) : null;
}
