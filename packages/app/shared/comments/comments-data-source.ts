import { chunkInlineImageAttachmentIds } from "@repo/api/src/types/attachment";
import type { CommentSurface, ThreadStatus } from "@repo/api/src/types/comment";
import {
  attachmentDownloadResponseSchema,
  type CommentAttachmentUpload,
  commentAttachmentUploadSchema,
  type ResolvedCommentAttachmentImages,
  resolvedCommentAttachmentImagesSchema,
} from "@repo/api/src/types/comment-attachment-transfer";
import {
  type ArtifactCommentsResponse,
  artifactCommentsResponseSchema,
  type CommentThreadDto,
  type CreateCommentThreadRequest,
  commentApiPaths,
  commentThreadDtoSchema,
  type EditCommentRequest,
  type ReplyToCommentThreadRequest,
} from "@repo/api/src/types/comment-thread-dto";
import { z } from "zod";
import type { ApiRequestOptions } from "../api/api-timeout";

export type CommentsListOptions = {
  cursor?: string;
  surface?: CommentSurface;
  status?: ThreadStatus;
  signal?: AbortSignal;
};

export type CommentsDataSource = {
  list(
    targetId: string,
    options?: CommentsListOptions
  ): Promise<ArtifactCommentsResponse>;
  getThread(
    threadId: string,
    options?: { signal?: AbortSignal }
  ): Promise<CommentThreadDto>;
  createThread(
    artifactId: string,
    request: CreateCommentThreadRequest
  ): Promise<CommentThreadDto>;
  reply(
    threadId: string,
    request: ReplyToCommentThreadRequest
  ): Promise<CommentThreadDto>;
  update(
    commentId: string,
    request: EditCommentRequest
  ): Promise<CommentThreadDto>;
  delete(commentId: string): Promise<void>;
  resolve(threadId: string): Promise<CommentThreadDto>;
  reopen(threadId: string): Promise<CommentThreadDto>;
  retrySync(threadId: string): Promise<CommentThreadDto>;
  react(commentId: string, emoji: string): Promise<CommentThreadDto>;
  unreact(commentId: string, emoji: string): Promise<CommentThreadDto>;
  startAttachmentUpload(
    commentId: string,
    file: { name: string; mimeType: string; size: number }
  ): Promise<CommentAttachmentUpload>;
  completeAttachmentUpload(attachmentId: string): Promise<CommentThreadDto>;
  removeAttachment(attachmentId: string): Promise<CommentThreadDto>;
  attachmentDownloadUrl(attachmentId: string): Promise<string>;
  resolveAttachmentImages(
    artifactId: string,
    attachmentIds: readonly string[]
  ): Promise<ResolvedCommentAttachmentImages>;
};

export type CommentsHttpClient = {
  get(path: string, options?: ApiRequestOptions): Promise<unknown>;
  post(path: string, data: unknown): Promise<unknown>;
  patch(path: string, data: unknown): Promise<unknown>;
  put(path: string, data: unknown): Promise<unknown>;
  delete(path: string): Promise<unknown>;
};

export class CommentsResponseInvalidError extends Error {
  readonly issues: z.core.$ZodIssue[];

  constructor(issues: z.core.$ZodIssue[]) {
    super("The comments response did not match its contract.");
    this.name = "CommentsResponseInvalidError";
    this.issues = issues;
  }
}

export function createHttpCommentsDataSource(
  api: CommentsHttpClient
): CommentsDataSource {
  const thread = async (request: Promise<unknown>) =>
    validated(commentThreadDtoSchema, await request);
  return {
    list: async (targetId, options = {}) =>
      validated(
        artifactCommentsResponseSchema,
        await api.get(listPath(targetId, options), {
          cache: "no-store",
          ...(options.signal ? { signal: options.signal } : {}),
        })
      ),
    getThread: (threadId, options = {}) =>
      thread(
        api.get(commentApiPaths.thread(threadId), {
          cache: "no-store",
          ...(options.signal ? { signal: options.signal } : {}),
        })
      ),
    createThread: (artifactId, request) =>
      thread(api.post(commentApiPaths.artifactThreads(artifactId), request)),
    reply: (threadId, request) =>
      thread(api.post(commentApiPaths.threadReplies(threadId), request)),
    update: (commentId, request) =>
      thread(api.patch(commentApiPaths.comment(commentId), request)),
    delete: async (commentId) => {
      validated(
        deletedResponseSchema,
        await api.delete(commentApiPaths.comment(commentId))
      );
    },
    resolve: (threadId) =>
      thread(api.post(commentApiPaths.threadResolve(threadId), {})),
    reopen: (threadId) =>
      thread(api.post(commentApiPaths.threadReopen(threadId), {})),
    retrySync: (threadId) =>
      thread(api.post(commentApiPaths.threadRetrySync(threadId), {})),
    react: (commentId, emoji) =>
      thread(api.put(commentApiPaths.commentReaction(commentId, emoji), {})),
    unreact: (commentId, emoji) =>
      thread(api.delete(commentApiPaths.commentReaction(commentId, emoji))),
    startAttachmentUpload: async (commentId, file) =>
      validated(
        commentAttachmentUploadSchema,
        await api.post(commentApiPaths.commentAttachments(commentId), file)
      ),
    completeAttachmentUpload: (attachmentId) =>
      thread(api.post(commentApiPaths.attachmentComplete(attachmentId), {})),
    removeAttachment: (attachmentId) =>
      thread(api.delete(commentApiPaths.attachment(attachmentId))),
    attachmentDownloadUrl: async (attachmentId) =>
      validated(
        attachmentDownloadResponseSchema,
        await api.get(commentApiPaths.attachment(attachmentId), {
          cache: "no-store",
        })
      ).downloadUrl,
    resolveAttachmentImages: async (artifactId, attachmentIds) => {
      const pages = await Promise.all(
        chunkInlineImageAttachmentIds(attachmentIds).map(async (chunk) =>
          validated(
            resolvedCommentAttachmentImagesSchema,
            await api.post(
              commentApiPaths.artifactAttachmentsResolve(artifactId),
              { attachmentIds: chunk }
            )
          )
        )
      );
      return {
        images: pages.flatMap((page) => page.images),
        skipped: pages.flatMap((page) => page.skipped),
      };
    },
  };
}

const deletedResponseSchema = z.object({ deleted: z.literal(true) });

function validated<T>(schema: z.ZodType<T>, body: unknown): T {
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    throw new CommentsResponseInvalidError(parsed.error.issues);
  }
  return parsed.data;
}

function listPath(targetId: string, options: CommentsListOptions): string {
  const query = new URLSearchParams();
  if (options.surface) {
    query.set("surface", options.surface);
  }
  if (options.status) {
    query.set("status", options.status);
  }
  if (options.cursor) {
    query.set("cursor", options.cursor);
  }
  const search = query.toString();
  const path = commentApiPaths.artifactComments(targetId);
  return search ? `${path}?${search}` : path;
}
