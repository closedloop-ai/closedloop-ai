import type {
  BranchTraceCommentCollectionQuery,
  TraceComment,
  TraceCommentDeleteResult,
  TraceCommentDraft,
  TraceCommentReplyDraft,
  TraceCommentTarget,
  TraceCommentUpdate,
} from "@repo/api/src/types/comment";
import {
  CommentSurface,
  CommentTargetType,
  normalizeTraceCommentKind,
  TRACE_COMMENT_INCLUDE_THREAD_PARAM,
  traceCommentPath,
  traceCommentRepliesPath,
  traceCommentRetrySyncPath,
  traceCommentsPath,
} from "@repo/api/src/types/comment";
import {
  branchSessionTraceCommentsQuery,
  traceCommentResponseSchema,
} from "@repo/api/src/types/trace-comment-response";
import { z } from "zod";
import type { ApiRequestOptions } from "../api/api-timeout";

export type TraceCommentsDataSourceCapabilities = {
  branchTimelineWrites: true;
};

export type TraceCommentReadOptions = Pick<
  ApiRequestOptions,
  "signal" | "timeoutMs"
> & {
  includeThreadId?: string;
};

export type TraceCommentsDataSource = {
  scope: string;
  listBranchSessions?(
    branchId: string,
    options?: TraceCommentReadOptions
  ): Promise<TraceComment[] | null>;
  capabilities?: TraceCommentsDataSourceCapabilities;
  list(
    target: TraceCommentTarget,
    collection?: BranchTraceCommentCollectionQuery,
    options?: TraceCommentReadOptions
  ): Promise<TraceComment[]>;
  create(
    target: TraceCommentTarget,
    draft: TraceCommentDraft,
    collection?: BranchTraceCommentCollectionQuery
  ): Promise<TraceComment>;
  reply(
    target: TraceCommentTarget,
    commentId: string,
    draft: TraceCommentReplyDraft,
    collection?: BranchTraceCommentCollectionQuery
  ): Promise<TraceComment>;
  update(
    target: TraceCommentTarget,
    commentId: string,
    update: TraceCommentUpdate,
    collection?: BranchTraceCommentCollectionQuery
  ): Promise<TraceComment>;
  delete(
    target: TraceCommentTarget,
    commentId: string,
    collection?: BranchTraceCommentCollectionQuery
  ): Promise<TraceCommentDeleteResult>;
  retrySync?(
    target: TraceCommentTarget,
    commentId: string,
    collection?: BranchTraceCommentCollectionQuery
  ): Promise<TraceComment[]>;
};

export type TraceCommentCollectionRead = {
  comments: TraceComment[];
  rejectedCount: number;
};

type TraceCommentsHttpClient = {
  get<T>(path: string, options?: ApiRequestOptions): Promise<T>;
  post<T>(path: string, data: unknown): Promise<T>;
  patch<T>(path: string, data: unknown): Promise<T>;
  delete<T>(path: string): Promise<T>;
};

export function createHttpTraceCommentsDataSource(
  api: TraceCommentsHttpClient
): TraceCommentsDataSource {
  return {
    scope: "http",
    capabilities: { branchTimelineWrites: true },
    listBranchSessions: async (branchId, options) => {
      const query = new URLSearchParams(branchSessionTraceCommentsQuery);
      const target = { type: CommentTargetType.Branch, id: branchId };
      try {
        const incoming = await api.get<unknown>(
          `${traceCommentsPath(target)}?${query}`,
          { cache: "no-store", ...options }
        );
        return z.array(traceCommentResponseSchema).parse(incoming);
      } catch (error) {
        if (z.object({ status: z.literal(400) }).safeParse(error).success) {
          return null;
        }
        throw error;
      }
    },
    list: async (target, collection, options) => {
      const { includeThreadId, ...requestOptions } = options ?? {};
      return (
        await api.get<TraceComment[]>(
          traceCommentsCollectionReadPath(target, collection, includeThreadId),
          { cache: "no-store", ...requestOptions }
        )
      ).map(withNormalizedKind);
    },
    create: async (target, draft, collection) =>
      withNormalizedKind(
        await api.post<TraceComment>(
          traceCommentsCollectionPath(target, collection),
          draft
        )
      ),
    reply: async (target, commentId, draft, collection) =>
      withNormalizedKind(
        await api.post<TraceComment>(
          withCollectionQuery(
            traceCommentRepliesPath(target, commentId),
            target,
            collection
          ),
          draft
        )
      ),
    update: async (target, commentId, update, collection) =>
      withNormalizedKind(
        await api.patch<TraceComment>(
          withCollectionQuery(
            traceCommentPath(target, commentId),
            target,
            collection
          ),
          update
        )
      ),
    delete: (target, commentId, collection) =>
      api.delete<TraceCommentDeleteResult>(
        withCollectionQuery(
          traceCommentPath(target, commentId),
          target,
          collection
        )
      ),
    retrySync: async (target, commentId, collection) =>
      (
        await api.post<TraceComment[]>(
          withCollectionQuery(
            traceCommentRetrySyncPath(target, commentId),
            target,
            collection
          ),
          {}
        )
      ).map(withNormalizedKind),
  };
}

export function normalizedCommentSurface(
  target: TraceCommentTarget,
  collection?: BranchTraceCommentCollectionQuery
) {
  if (target.type === CommentTargetType.Session) {
    return CommentSurface.SessionDetail;
  }
  return collection?.surface ?? CommentSurface.BranchDetail;
}

export async function readTraceCommentCollection(
  dataSource: TraceCommentsDataSource,
  target: TraceCommentTarget,
  collection?: BranchTraceCommentCollectionQuery,
  options?: TraceCommentReadOptions
): Promise<TraceCommentCollectionRead> {
  const incoming = await dataSource.list(target, collection, options);
  const comments = incoming.filter((comment) =>
    traceCommentMatchesCollection(comment, target, collection)
  );
  return {
    comments,
    rejectedCount: incoming.length - comments.length,
  };
}

export function isTraceCommentWriteSupported(
  dataSource: TraceCommentsDataSource,
  target: TraceCommentTarget,
  collection?: BranchTraceCommentCollectionQuery
): boolean {
  return !(
    target.type === CommentTargetType.Branch &&
    normalizedCommentSurface(target, collection) ===
      CommentSurface.BranchTimeline &&
    dataSource.capabilities?.branchTimelineWrites !== true
  );
}

export function assertTraceCommentWriteSupported(
  dataSource: TraceCommentsDataSource,
  target: TraceCommentTarget,
  collection?: BranchTraceCommentCollectionQuery
): void {
  if (!isTraceCommentWriteSupported(dataSource, target, collection)) {
    throw new TraceCommentCapabilityError();
  }
}

export function executeTraceCommentRetrySync(
  dataSource: TraceCommentsDataSource,
  target: TraceCommentTarget,
  commentId: string,
  collection?: BranchTraceCommentCollectionQuery
): Promise<TraceComment[]> {
  const retrySync = dataSource.retrySync;
  if (!retrySync) {
    throw new Error("This trace-comment source cannot retry a failed sync.");
  }
  return collection === undefined
    ? retrySync.call(dataSource, target, commentId)
    : retrySync.call(dataSource, target, commentId, collection);
}

export function assertTraceCommentMutationResult(
  comment: TraceComment,
  target: TraceCommentTarget,
  collection?: BranchTraceCommentCollectionQuery
): TraceComment {
  if (!traceCommentMatchesCollection(comment, target, collection)) {
    throw new TraceCommentCollectionMismatchError();
  }
  return comment;
}

export class TraceCommentCapabilityError extends Error {
  constructor() {
    super("This trace-comment source does not support Branch timeline writes.");
    this.name = "TraceCommentCapabilityError";
  }
}

export class TraceCommentCollectionMismatchError extends Error {
  constructor() {
    super("The trace-comment response did not match the requested collection.");
    this.name = "TraceCommentCollectionMismatchError";
  }
}

function traceCommentMatchesCollection(
  comment: TraceComment,
  target: TraceCommentTarget,
  collection?: BranchTraceCommentCollectionQuery
): boolean {
  return (
    comment.target?.type === target.type &&
    comment.target.id === target.id &&
    comment.surface === normalizedCommentSurface(target, collection)
  );
}

function traceCommentsCollectionPath(
  target: TraceCommentTarget,
  collection?: BranchTraceCommentCollectionQuery
): string {
  const path = traceCommentsPath(target);
  if (target.type === CommentTargetType.Session) {
    return path;
  }
  const query = new URLSearchParams({
    surface: normalizedCommentSurface(target, collection),
  });
  return `${path}?${query.toString()}`;
}

function withCollectionQuery(
  path: string,
  target: TraceCommentTarget,
  collection?: BranchTraceCommentCollectionQuery
): string {
  if (target.type === CommentTargetType.Session) {
    return path;
  }
  const query = new URLSearchParams({
    surface: normalizedCommentSurface(target, collection),
  });
  return `${path}?${query.toString()}`;
}

function withNormalizedKind(comment: TraceComment): TraceComment {
  return { ...comment, kind: normalizeTraceCommentKind(comment.kind) };
}

function traceCommentsCollectionReadPath(
  target: TraceCommentTarget,
  collection: BranchTraceCommentCollectionQuery | undefined,
  includeThreadId: string | undefined
): string {
  const path = traceCommentsCollectionPath(target, collection);
  if (!includeThreadId) {
    return path;
  }
  const separator = path.includes("?") ? "&" : "?";
  const query = new URLSearchParams({
    [TRACE_COMMENT_INCLUDE_THREAD_PARAM]: includeThreadId,
  });
  return `${path}${separator}${query.toString()}`;
}
