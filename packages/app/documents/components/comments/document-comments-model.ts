import { CommentSurface } from "@repo/api/src/types/comment";
import type { ArtifactCommentAddress } from "@repo/app/documents/components/artifact-activity/artifact-activity-rows";
import { useCommentHrefBuilder } from "@repo/app/shared/components/comments/use-comment-link-props";
import {
  CommentsPaneOpenKey,
  CommentsPaneWidthKey,
} from "@repo/app/shared/components/comments/use-comments-pane-state";
import { ArtifactDetailTab } from "@repo/app/shared/lib/artifact-detail-tab";
import { useCallback } from "react";

export type DocumentCommentsPaneKeys = Readonly<{
  open: CommentsPaneOpenKey;
  width: CommentsPaneWidthKey;
}>;

const DOCUMENT_COMMENTS_PANE_KEYS: Readonly<
  Record<ArtifactDetailTab, DocumentCommentsPaneKeys | null>
> = {
  [ArtifactDetailTab.Artifact]: {
    open: CommentsPaneOpenKey.DocumentArtifact,
    width: CommentsPaneWidthKey.DocumentArtifact,
  },
  [ArtifactDetailTab.Sessions]: {
    open: CommentsPaneOpenKey.DocumentSessions,
    width: CommentsPaneWidthKey.DocumentSessions,
  },
  [ArtifactDetailTab.Components]: null,
  [ArtifactDetailTab.Details]: null,
  [ArtifactDetailTab.Activity]: null,
};

export function documentCommentsPaneKeysForTab(
  tab: ArtifactDetailTab
): DocumentCommentsPaneKeys | null {
  return DOCUMENT_COMMENTS_PANE_KEYS[tab];
}

const DOCUMENT_COMMENTS_RAIL_TAB_BY_SURFACE: Readonly<
  Record<CommentSurface, ArtifactDetailTab>
> = {
  [CommentSurface.SessionDetail]: ArtifactDetailTab.Artifact,
  [CommentSurface.BranchDetail]: ArtifactDetailTab.Artifact,
  [CommentSurface.BranchTimeline]: ArtifactDetailTab.Artifact,
  [CommentSurface.DocumentDetail]: ArtifactDetailTab.Artifact,
  [CommentSurface.DocumentTimeline]: ArtifactDetailTab.Sessions,
};

export function documentCommentsRailTab(
  surface: CommentSurface | null
): ArtifactDetailTab {
  return surface === null
    ? ArtifactDetailTab.Artifact
    : DOCUMENT_COMMENTS_RAIL_TAB_BY_SURFACE[surface];
}

export function useDocumentCommentHref(): (
  address: ArtifactCommentAddress
) => string {
  const buildHref = useCommentHrefBuilder();
  return useCallback(
    ({ surface, threadId }: ArtifactCommentAddress) =>
      buildHref({ railTab: documentCommentsRailTab(surface), threadId }),
    [buildHref]
  );
}
