import type {
  CommentDto,
  CommentThreadDto,
} from "@repo/api/src/types/comment-thread-dto";
import { uploadToS3 } from "../lib/s3-upload";
import type { CommentsDataSource } from "./comments-data-source";

export async function uploadCommentAttachments(
  dataSource: CommentsDataSource,
  commentId: string,
  files: readonly File[],
  onConfirmed: (thread: CommentThreadDto) => void
): Promise<void> {
  for (const file of files) {
    const { attachmentId, uploadUrl } = await dataSource.startAttachmentUpload(
      commentId,
      { name: file.name, mimeType: file.type, size: file.size }
    );
    await uploadToS3(uploadUrl, file, file.type);
    onConfirmed(await dataSource.completeAttachmentUpload(attachmentId));
  }
}

export function repliedCommentId(
  heldCommentIds: readonly string[],
  after: CommentThreadDto
): string | null {
  const held = new Set(heldCommentIds);
  const written = after.comments.filter(
    (comment: CommentDto) =>
      !held.has(comment.id) && comment.permissions.canEdit
  );
  return written.at(-1)?.id ?? null;
}
