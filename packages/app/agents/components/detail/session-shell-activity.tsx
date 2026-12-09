"use client";

import { ArtifactActivityPanel } from "@repo/app/documents/components/artifact-activity/artifact-activity-panel";
import type { ArtifactCommentAddress } from "@repo/app/documents/components/artifact-activity/artifact-activity-rows";
import { ActivityArtifactKind } from "@repo/app/documents/components/feed-sidebar/sources/activity-card";
import { useSessionActivityFeed } from "../../hooks/use-session-activity-feed";

export function SessionShellActivity({
  buildCommentHref,
  sessionId,
}: Readonly<{
  buildCommentHref: (address: ArtifactCommentAddress) => string;
  sessionId: string;
}>) {
  const feed = useSessionActivityFeed(sessionId);
  return (
    <ArtifactActivityPanel
      artifactKind={ActivityArtifactKind.Session}
      buildCommentHref={buildCommentHref}
      feed={feed}
    />
  );
}
