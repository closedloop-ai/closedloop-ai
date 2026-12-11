"use client";

import { ArtifactType } from "@repo/api/src/types/artifact";
import { CommentAnchorKind } from "@repo/api/src/types/comment-anchor-kind";
import { ArtifactDetailTab } from "../../shared/lib/artifact-detail-tab";
import { useInboxThread } from "./use-inbox-thread";
import { useInboxThreadLink } from "./use-inbox-thread-link";

export function useInboxSideThread({
  selected,
  threadId,
  artifactType,
}: {
  selected: boolean;
  threadId: string | null;
  artifactType: ArtifactType | undefined;
}): { contentTab: ArtifactDetailTab | undefined } {
  const sideThreadId = selected ? threadId : null;
  useInboxThreadLink(sideThreadId);
  const anchor = useInboxThread(sideThreadId).thread.data?.anchor;
  const onTrace =
    artifactType === ArtifactType.Session &&
    anchor?.kind === CommentAnchorKind.Trace;
  return {
    contentTab: onTrace ? ArtifactDetailTab.Sessions : undefined,
  };
}
