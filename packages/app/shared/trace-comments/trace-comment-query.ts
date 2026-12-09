import type {
  BranchTraceCommentCollectionQuery,
  TraceCommentTarget,
} from "@repo/api/src/types/comment";
import { OWNS_AUTH_REJECTION_META_KEY } from "../query/auth-rejection-store";
import { normalizedCommentSurface } from "./trace-comments-data-source";

export const traceCommentKeys = {
  all: ["trace-comments"] as const,
  target: (
    scope: string,
    target: TraceCommentTarget,
    collection?: BranchTraceCommentCollectionQuery
  ) =>
    [
      ...traceCommentKeys.all,
      scope,
      target.type,
      target.id,
      normalizedCommentSurface(target, collection),
    ] as const,
};

export const traceCommentsLiveQueryOptions = {
  staleTime: 0,
  refetchOnReconnect: "always",
  refetchOnWindowFocus: true,
  meta: { [OWNS_AUTH_REJECTION_META_KEY]: true },
} as const;
