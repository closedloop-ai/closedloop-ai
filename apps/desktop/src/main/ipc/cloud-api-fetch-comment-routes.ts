import {
  CommentTargetType,
  hasTraceCommentRoutes,
  type TraceCommentTarget,
  traceCommentRetrySyncPath,
} from "@repo/api/src/types/comment";
import { commentApiPaths } from "@repo/api/src/types/comment-thread-dto";

const ROUTE_ID_PLACEHOLDER = "ROUTEID";

const ID_SEGMENT = "[^/]+";

const COMMENT_ID_SEGMENT = `(?!(?:threads|attachments)(?:/|$))${ID_SEGMENT}`;

export const COMMENT_ATTACHMENT_UPLOAD_ROUTE = routePattern(
  commentApiPaths.commentAttachments,
  COMMENT_ID_SEGMENT
);

export const COMMENT_DRAFT_ATTACHMENT_UPLOAD_ROUTE = routePattern(
  commentApiPaths.artifactDraftAttachments
);

export const COMMENT_ATTACHMENTS_RESOLVE_ROUTE = routePattern(
  commentApiPaths.artifactAttachmentsResolve
);

export const UNIFIED_COMMENT_WRITE_ROUTES = {
  POST: [
    routePattern(commentApiPaths.artifactThreads),
    routePattern(commentApiPaths.threadReplies),
    routePattern(commentApiPaths.threadResolve),
    routePattern(commentApiPaths.threadReopen),
    routePattern(commentApiPaths.threadRetrySync),
    COMMENT_ATTACHMENT_UPLOAD_ROUTE,
    routePattern(commentApiPaths.attachmentComplete),
    COMMENT_DRAFT_ATTACHMENT_UPLOAD_ROUTE,
    routePattern(commentApiPaths.draftAttachmentComplete),
    COMMENT_ATTACHMENTS_RESOLVE_ROUTE,
  ],
  PUT: [commentReactionPattern()],
  PATCH: [routePattern(commentApiPaths.comment, COMMENT_ID_SEGMENT)],
  DELETE: [
    routePattern(commentApiPaths.comment, COMMENT_ID_SEGMENT),
    commentReactionPattern(),
    routePattern(commentApiPaths.attachment),
  ],
} as const satisfies Record<string, readonly RegExp[]>;

export const TRACE_COMMENT_RETRY_SYNC_ROUTE = traceCommentRoutePattern(
  traceCommentRetrySyncPath
);

function routePattern(
  buildPath: (id: string) => string,
  idSegment = ID_SEGMENT
): RegExp {
  const parts = buildPath(ROUTE_ID_PLACEHOLDER).split(ROUTE_ID_PLACEHOLDER);
  if (parts.length !== 2) {
    throw new Error("A comment route must carry exactly one id segment.");
  }
  const [prefix, suffix] = parts;
  return new RegExp(`^${prefix}${idSegment}${suffix}$`);
}

function commentReactionPattern(): RegExp {
  const parts = commentApiPaths
    .commentReaction(ROUTE_ID_PLACEHOLDER, ROUTE_ID_PLACEHOLDER)
    .split(ROUTE_ID_PLACEHOLDER);
  if (parts.length !== 3) {
    throw new Error("A reaction route must carry exactly two ids.");
  }
  const [prefix, middle, suffix] = parts;
  return new RegExp(
    `^${prefix}${COMMENT_ID_SEGMENT}${middle}${ID_SEGMENT}${suffix}$`
  );
}

function traceCommentRoutePattern(
  buildPath: (target: TraceCommentTarget, commentId: string) => string
): RegExp {
  const owners = Object.values(CommentTargetType)
    .filter(hasTraceCommentRoutes)
    .map((type) => {
      const parts = buildPath(
        { type, id: ROUTE_ID_PLACEHOLDER },
        ROUTE_ID_PLACEHOLDER
      ).split(ROUTE_ID_PLACEHOLDER);
      if (parts.length !== 3) {
        throw new Error("A trace-comment route must carry exactly two ids.");
      }
      return parts.join(ID_SEGMENT);
    });
  return new RegExp(`^(?:${owners.join("|")})$`);
}
