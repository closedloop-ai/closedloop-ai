"use client";

import { CommentSurface } from "@repo/api/src/types/comment";
import { ArtifactActivityPanel } from "@repo/app/documents/components/artifact-activity/artifact-activity-panel";
import type { ArtifactCommentAddress } from "@repo/app/documents/components/artifact-activity/artifact-activity-rows";
import { ActivityArtifactKind } from "@repo/app/documents/components/feed-sidebar/sources/activity-card";
import { useCommentHrefBuilder } from "@repo/app/shared/components/comments/use-comment-link-props";
import { ArtifactDetailTab } from "@repo/app/shared/lib/artifact-detail-tab";
import { useCallback } from "react";
import { useBranchActivityFeed } from "../../hooks/use-branch-activity-feed";

export function BranchShellActivity({
  branchId,
}: Readonly<{ branchId: string }>) {
  const feed = useBranchActivityFeed(branchId);
  const buildHref = useCommentHrefBuilder();
  const buildCommentHref = useCallback(
    ({ surface, threadId }: ArtifactCommentAddress) =>
      buildHref({ railTab: branchCommentRailTab(surface), threadId }),
    [buildHref]
  );
  return (
    <ArtifactActivityPanel
      artifactKind={ActivityArtifactKind.Branch}
      buildCommentHref={buildCommentHref}
      feed={feed}
    />
  );
}

function branchCommentRailTab(
  surface: CommentSurface | null
): ArtifactDetailTab {
  return surface === CommentSurface.BranchTimeline
    ? ArtifactDetailTab.Sessions
    : ArtifactDetailTab.Artifact;
}
