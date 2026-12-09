import type {
  ArtifactCommentsResponse,
  CommentAttachmentDto,
  CommentThreadDto,
} from "@repo/api/src/types/comment-thread-dto";
import { vi } from "vitest";
import {
  FULL_CAPABILITIES,
  makeComment,
  makeThread,
} from "../../components/comments/comments-pane.fixtures";
import type { CommentsDataSource } from "../comments-data-source";

export const ORG_ID = "0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b";
export const ARTIFACT_ID = "0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a60";

export function threadId(index: number): string {
  return `0190a1b2-c3d4-7e5f-8a9b-${String(index).padStart(12, "0")}`;
}

export function threadsOf(count: number): CommentThreadDto[] {
  return Array.from({ length: count }, (_, index) =>
    makeThread({ id: threadId(index), artifactId: ARTIFACT_ID })
  );
}

export function pagedList(
  threads: readonly CommentThreadDto[],
  over: Partial<ArtifactCommentsResponse> = {}
): CommentsDataSource["list"] {
  return (_targetId, options = {}) => {
    const start = options.cursor ? Number(options.cursor) : 0;
    const end = start + 50;
    return Promise.resolve({
      artifactId: ARTIFACT_ID,
      capabilities: FULL_CAPABILITIES,
      threads: threads.slice(start, end),
      nextCursor: end < threads.length ? String(end) : null,
      ...over,
    });
  };
}

export function fakeCommentsSource(threads: readonly CommentThreadDto[] = []) {
  const unexpected = <Method extends keyof CommentsDataSource>(name: Method) =>
    vi.fn<CommentsDataSource[Method]>(() =>
      Promise.reject(new Error(`unexpected ${name}`))
    );
  return {
    list: vi.fn<CommentsDataSource["list"]>(pagedList(threads)),
    getThread: unexpected("getThread"),
    createThread: unexpected("createThread"),
    reply: unexpected("reply"),
    update: unexpected("update"),
    delete: unexpected("delete"),
    resolve: unexpected("resolve"),
    reopen: unexpected("reopen"),
    retrySync: unexpected("retrySync"),
    react: unexpected("react"),
    unreact: unexpected("unreact"),
    startAttachmentUpload: unexpected("startAttachmentUpload"),
    completeAttachmentUpload: unexpected("completeAttachmentUpload"),
    removeAttachment: unexpected("removeAttachment"),
    attachmentDownloadUrl: unexpected("attachmentDownloadUrl"),
    resolveAttachmentImages: unexpected("resolveAttachmentImages"),
  } satisfies CommentsDataSource;
}

export function imageAttachment(id: string): CommentAttachmentDto {
  return {
    id,
    name: `${id}.png`,
    mimeType: "image/png",
    size: 1,
    downloadPath: `/comments/attachments/${id}`,
  };
}

export function withImage(
  thread: CommentThreadDto,
  attachment: CommentAttachmentDto
): CommentThreadDto {
  return {
    ...thread,
    comments: [
      makeComment({
        attachments: [attachment],
        body: "Look",
        threadId: thread.id,
      }),
    ],
  };
}

export function resolveImagesFor(
  source: ReturnType<typeof fakeCommentsSource>
): void {
  source.resolveAttachmentImages.mockImplementation((_artifactId, ids) =>
    Promise.resolve({
      images: ids.map((attachmentId) => ({
        attachmentId,
        url: `https://files.example/${attachmentId}`,
        filename: `${attachmentId}.png`,
        mimeType: "image/png",
        sizeBytes: 1,
        expiresAt: "2099-01-01T00:00:00.000Z",
      })),
      skipped: [],
    })
  );
}
