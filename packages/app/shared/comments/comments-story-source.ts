import type { CollectionCapabilities } from "@repo/api/src/types/comment-capabilities";
import type { CommentThreadDto } from "@repo/api/src/types/comment-thread-dto";
import type {
  CommentsDataSource,
  CommentsListOptions,
} from "./comments-data-source";

export function storyCommentsSource({
  capabilities,
  read,
}: {
  capabilities: CollectionCapabilities;
  read: (
    targetId: string,
    options: CommentsListOptions
  ) => { artifactId: string; threads: CommentThreadDto[] };
}): CommentsDataSource {
  const refuse = () =>
    Promise.reject(new Error("Story comments are read-only."));
  return {
    list: (targetId, options = {}) =>
      Promise.resolve({
        ...read(targetId, options),
        capabilities,
        nextCursor: null,
      }),
    getThread: refuse,
    createThread: refuse,
    reply: refuse,
    update: refuse,
    delete: refuse,
    resolve: refuse,
    reopen: refuse,
    retrySync: refuse,
    react: refuse,
    unreact: refuse,
    startAttachmentUpload: refuse,
    completeAttachmentUpload: refuse,
    removeAttachment: refuse,
    attachmentDownloadUrl: refuse,
    resolveAttachmentImages: refuse,
  };
}
