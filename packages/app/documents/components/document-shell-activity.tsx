"use client";

import type { DocumentDetail } from "@repo/api/src/types/document";
import {
  ACTIVITY_TIMELINE_TITLE,
  ArtifactPlainPanel,
} from "@repo/app/shared/components/artifact-detail-shell/artifact-plain-panel";
import { useArtifactActivityFeed } from "../hooks/use-artifact-activity-feed";
import { ArtifactActivityPanel } from "./artifact-activity/artifact-activity-panel";
import { useDocumentCommentHref } from "./comments/document-comments-model";
import { ActivityArtifactKind } from "./feed-sidebar/sources/activity-card";

export function DocumentShellActivity({
  document,
}: Readonly<{ document: DocumentDetail }>) {
  const feed = useArtifactActivityFeed(document.id);
  const buildCommentHref = useDocumentCommentHref();

  return (
    <ArtifactPlainPanel label={ACTIVITY_TIMELINE_TITLE}>
      <ArtifactActivityPanel
        artifactKind={ActivityArtifactKind.Document}
        buildCommentHref={buildCommentHref}
        documentType={document.type}
        feed={{ ...feed, supported: true }}
      />
    </ArtifactPlainPanel>
  );
}
