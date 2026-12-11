import {
  ActivityFeedItemSource,
  type ArtifactActivityFeedItem,
} from "@repo/api/src/types/artifact-activity-feed";
import { CommentSurface } from "@repo/api/src/types/comment";
import { FeedItemKind } from "@repo/app/documents/components/feed-sidebar/feed-item";
import { ACTIVITY_SOURCE_ID } from "@repo/app/documents/components/feed-sidebar/sources/activity-types";
import { isRecord } from "@repo/lib/harness/type-guards";
import {
  type ActivityTimelineRow,
  ActivityTimelineRowKind,
} from "./activity-timeline";

export type ArtifactCommentAddress = Readonly<{
  threadId: string;
  surface: CommentSurface | null;
}>;

type MapInput = Readonly<{
  events: readonly ArtifactActivityFeedItem[];
  buildCommentHref: (address: ArtifactCommentAddress) => string;
}>;

export function toArtifactActivityRows({
  events,
  buildCommentHref,
}: MapInput): readonly ActivityTimelineRow[] {
  return events.map(
    (event) => toCommentRow(event, buildCommentHref) ?? toActivityRow(event)
  );
}

function toCommentRow(
  event: ArtifactActivityFeedItem,
  buildCommentHref: (address: ArtifactCommentAddress) => string
): ActivityTimelineRow | null {
  if (event.source !== ActivityFeedItemSource.Comment) {
    return null;
  }
  const threadId = readThreadId(event.payload);
  if (!threadId) {
    return null;
  }
  return {
    kind: ActivityTimelineRowKind.Comment,
    id: event.id,
    authorId: event.actor.id ?? "",
    authorKind: event.actor.kind,
    ...(event.actor.externalName
      ? { authorExternalName: event.actor.externalName }
      : {}),
    createdAt: event.createdAt,
    href: buildCommentHref({
      threadId,
      surface: readCommentSurface(event.payload),
    }),
  };
}

function toActivityRow(event: ArtifactActivityFeedItem): ActivityTimelineRow {
  return {
    kind: ActivityTimelineRowKind.Activity,
    item: {
      id: event.id,
      kind: FeedItemKind.Activity,
      sourceId: ACTIVITY_SOURCE_ID,
      createdAt: event.createdAt,
      event,
    },
  };
}

function readThreadId(
  payload: ArtifactActivityFeedItem["payload"]
): string | null {
  if (!isRecord(payload)) {
    return null;
  }
  const threadId = payload.threadId;
  return typeof threadId === "string" && threadId.length > 0 ? threadId : null;
}

function readCommentSurface(
  payload: ArtifactActivityFeedItem["payload"]
): CommentSurface | null {
  if (!isRecord(payload)) {
    return null;
  }
  const surface = payload.surface;
  return isCommentSurface(surface) ? surface : null;
}

const KNOWN_SURFACES: ReadonlySet<string> = new Set(
  Object.values(CommentSurface)
);

function isCommentSurface(value: unknown): value is CommentSurface {
  return typeof value === "string" && KNOWN_SURFACES.has(value);
}
