import type { CommentAnchorByKind } from "@repo/api/src/types/comment-anchor";
import { CommentAnchorKind } from "@repo/api/src/types/comment-anchor-kind";
import type { ExternalSyncRelationship } from "./external-sync-contract";

export type CapturedArtifactCommentAnchor = {
  [K in CommentAnchorKind]: Pick<CommentAnchorByKind[K], "kind"> &
    Partial<Omit<CommentAnchorByKind[K], "kind">>;
}[CommentAnchorKind];

export type ArtifactCommentSource = {
  provider: "native" | "liveblocks" | "github";
  externalId?: string;
  externalSync?: ExternalSyncRelationship;
  readOnly?: boolean;
};

export type ArtifactCommentStatus = "open" | "resolved";

export function commentAnchorKind(
  anchor: CapturedArtifactCommentAnchor | undefined,
  legacyTraceRow?: number
): CommentAnchorKind {
  if (anchor) {
    return anchor.kind;
  }
  return legacyTraceRow == null
    ? CommentAnchorKind.Artifact
    : CommentAnchorKind.Trace;
}
