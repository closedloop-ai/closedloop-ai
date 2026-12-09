import type { CommentTargetType } from "@repo/api/src/types/comment";
import { SearchEntityType } from "@repo/api/src/types/search-entity-kind";
import {
  commentProjection,
  searchIndexService,
} from "@/app/search/search-index-service";
import { commentArtifactTypeFor } from "./comment-target";

export function indexTraceCommentAfterCommit(input: {
  organizationId: string;
  commentId: string;
  body: string | null;
  authorId: string;
  anchorArtifactId: string;
  targetType: CommentTargetType;
  updatedAt: Date;
}): void {
  searchIndexService.indexAfterCommit(
    commentProjection({
      id: input.commentId,
      organizationId: input.organizationId,
      title: "Comment",
      body: input.body,
      anchorEntityId: input.anchorArtifactId,
      anchorEntityType: commentArtifactTypeFor(input.targetType),
      authorId: input.authorId,
      updatedAt: input.updatedAt,
    })
  );
}

export function removeTraceCommentAfterCommit(input: {
  organizationId: string;
  commentId: string;
}): void {
  searchIndexService.removeAfterCommit({
    organizationId: input.organizationId,
    entityType: SearchEntityType.Comment,
    entityId: input.commentId,
  });
}
