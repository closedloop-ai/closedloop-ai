import { CommentErrorCode } from "@repo/api/src/types/comment-error-code";
import { failure } from "@repo/api/src/types/common";
import { NextResponse } from "next/server";

const COMMENT_ERROR_HTTP_STATUS = {
  [CommentErrorCode.CapabilityDenied]: 403,
  [CommentErrorCode.StaleRevision]: 409,
  [CommentErrorCode.ClientIdConflict]: 409,
  [CommentErrorCode.AnchorInvalid]: 400,
  [CommentErrorCode.AnchorKindNotAllowed]: 400,
  [CommentErrorCode.ArtifactTypeNotSupported]: 400,
  [CommentErrorCode.NotFound]: 404,
  [CommentErrorCode.AttachmentNotBindable]: 409,
} as const satisfies Record<CommentErrorCode, number>;

export function commentErrorResponse(code: CommentErrorCode) {
  return NextResponse.json(failure(code, { code }), {
    status: commentErrorHttpStatus(code),
  });
}

export function commentErrorHttpStatus(code: CommentErrorCode): number {
  return COMMENT_ERROR_HTTP_STATUS[code];
}
