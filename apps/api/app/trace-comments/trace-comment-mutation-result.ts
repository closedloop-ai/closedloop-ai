import {
  CommentTargetType,
  type TraceComment,
} from "@repo/api/src/types/comment";
import type { CommentErrorCode } from "@repo/api/src/types/comment-error-code";
import {
  badRequestResponse,
  conflictResponse,
  forbiddenResponse,
  notFoundResponse,
} from "@/lib/route-utils";

export type TraceCommentFailureReason =
  | "not_found"
  | "forbidden"
  | "conflict"
  | "bad_request";

export type TraceCommentMutationFailure =
  | { ok: false; reason: "not_found" | "forbidden" }
  | { ok: false; reason: "conflict" | "bad_request"; code: CommentErrorCode };

export type TraceCommentMutationResult<T> =
  | { ok: true; value: T }
  | TraceCommentMutationFailure;

export function isTraceCommentMutationFailure(
  value: TraceComment | TraceCommentMutationFailure
): value is TraceCommentMutationFailure {
  return "ok" in value && value.ok === false;
}

export function traceCommentFailureResponse(
  failure: TraceCommentMutationFailure,
  targetType: CommentTargetType
) {
  switch (failure.reason) {
    case "forbidden":
      return forbiddenResponse();
    case "conflict":
      return conflictResponse(failure.code, { code: failure.code });
    case "bad_request":
      return badRequestResponse(failure.code, { code: failure.code });
    default:
      return notFoundResponse(getTargetLabel(targetType));
  }
}

export function getTargetLabel(type: CommentTargetType): string {
  return type === CommentTargetType.Session ? "Agent session" : "Branch";
}
