import { CommentCapability } from "@repo/api/src/types/comment-capabilities";
import { CommentErrorCode } from "@repo/api/src/types/comment-error-code";
import { Result } from "@repo/api/src/types/result";
import type { RecordWriteInTransaction } from "@/lib/record-write-in-transaction";
import {
  type AttachActor,
  authorizeAttach,
  deleteAttachmentObjects,
  findAuthoredUpload,
} from "./comment-attachment-commands";
import { createCommentLiveState } from "./comment-capabilities";
import type { CommentPresenter } from "./comment-command-lookup";
import {
  type CommentWrite,
  type CommentWritten,
  runCommentCommand,
} from "./comment-command-pipeline";
import { nativeCommentPolicyKey } from "./comment-target";
import { ThreadChangeKind } from "./comment-thread-signal";

export async function removeUpload<T>(
  input: AttachActor & { attachmentId: string; present: CommentPresenter<T> },
  recordWrite?: RecordWriteInTransaction<CommentWritten>
): Promise<Result<T, CommentErrorCode>> {
  const { target } = input;
  const liveState = input.liveState ?? createCommentLiveState(input.viewer);
  const authorized = await authorizeAttach({ ...input, liveState }, (db) =>
    findAuthoredUpload(db, input)
  );
  if (!authorized.ok) {
    return authorized;
  }
  return runCommentCommand({
    target,
    policyKey: nativeCommentPolicyKey(target.artifactType, target.surface),
    liveState,
    capability: CommentCapability.Attach,
    policies: input.policies,
    recordWrite,
    write: async (tx): Promise<Result<CommentWrite<T>, CommentErrorCode>> => {
      const found = await findAuthoredUpload(tx, input);
      if (!found.ok) {
        return found;
      }
      const { threadId, commentId, bucket, key, uploadedAt } = found.value;
      const { count } = await tx.commentAttachment.deleteMany({
        where: { id: input.attachmentId },
      });
      if (count === 0) {
        return Result.err(CommentErrorCode.NotFound);
      }
      return Result.ok({
        changes:
          uploadedAt === null
            ? []
            : [{ threadId, kind: ThreadChangeKind.Updated }],
        commentId,
        stored: true,
        present: (client) => input.present(client, { threadId }),
        afterCommit: () =>
          deleteAttachmentObjects(target.organizationId, [{ bucket, key }]),
      });
    },
  });
}
