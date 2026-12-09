"use client";

import type { ArtifactActivityFeedItem } from "@repo/api/src/types/artifact-activity-feed";
import { ActivityFeedActorKind } from "@repo/api/src/types/artifact-activity-feed";
import type { DocumentType } from "@repo/api/src/types/document";
import { ActivityCommentEntry } from "@repo/app/documents/components/artifact-activity/activity-comment-entry";
import { ActivityEntry } from "@repo/app/documents/components/artifact-activity/activity-entry";
import { ActivityParts } from "@repo/app/documents/components/artifact-activity/activity-parts";
import {
  ActivityActorAvatar,
  ActivityActorName,
  ActivityApiBadge,
} from "./activity-actor";
import {
  useOrgUserDirectory,
  useProjectDirectory,
  useTagDirectory,
} from "./activity-directory";
import {
  type ActivityLinkLookups,
  type ActivityLookups,
  describeActivityParts,
  resolveActivityActor,
} from "./activity-formatting";
import { activityChangedFieldKey } from "./activity-snapshot";
import {
  type ActivityFeedItem,
  ActivityArtifactKind as ArtifactKinds,
} from "./activity-types";

export const ActivityArtifactKind = ArtifactKinds;
export type ActivityArtifactKind =
  (typeof ActivityArtifactKind)[keyof typeof ActivityArtifactKind];

export function ActivityCard({
  item,
  documentType,
  artifactKind = ActivityArtifactKind.Document,
  links,
  now,
}: Readonly<{
  item: ActivityFeedItem;
  documentType?: DocumentType;
  artifactKind?: ActivityArtifactKind;
  links?: ActivityLinkLookups;
  now?: Date | number;
}>) {
  const { event } = item;
  const lookups = {
    ...useActivityLookups(event, { artifactKind, documentType }),
    ...links,
  };
  const description = describeActivityParts(event, lookups);

  return (
    <ActivityEntry
      actor={<ActivityActorName actor={description.actor} />}
      avatar={<ActivityActorAvatar actor={description.actor} />}
      badge={description.badge ? <ActivityApiBadge /> : undefined}
      createdAt={event.createdAt}
      now={now}
      suffix={description.suffix}
    >
      <ActivityParts parts={description.parts} />
    </ActivityEntry>
  );
}

function useActivityLookups(
  event: ArtifactActivityFeedItem,
  context: {
    artifactKind: ActivityArtifactKind;
    documentType: DocumentType | undefined;
  }
): ActivityLookups {
  const field = activityChangedFieldKey(event);
  const users = useOrgUserDirectory();
  const projects = useProjectDirectory(field === "projectId");
  const tags = useTagDirectory(field === "tag");

  return {
    users,
    projects,
    tags,
    universalStatus: true,
    artifactKind: context.artifactKind,
    documentType: context.documentType,
  };
}

export function ActivityCommentCard({
  authorId,
  authorKind = ActivityFeedActorKind.Human,
  authorExternalName,
  createdAt,
  href,
  body,
  unavailable = false,
  now,
}: Readonly<{
  authorId: string;
  authorKind?: ActivityFeedActorKind;
  authorExternalName?: string;
  createdAt: Date;
  href: string;
  body?: string | null;
  unavailable?: boolean;
  now?: Date | number;
}>) {
  const users = useOrgUserDirectory();
  const resolved = resolveActivityActor(
    { kind: authorKind, id: authorId, externalName: authorExternalName },
    users
  );
  return (
    <ActivityCommentEntry
      actor={<ActivityActorName actor={resolved} />}
      avatar={<ActivityActorAvatar actor={resolved} />}
      body={body}
      createdAt={createdAt}
      href={href}
      now={now}
      unavailable={unavailable}
    />
  );
}
