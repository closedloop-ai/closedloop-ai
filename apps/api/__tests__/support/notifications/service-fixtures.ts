import { BranchStatus } from "@repo/api/src/types/branch";
import { ThreadSource } from "@repo/api/src/types/comment";
import { CommentBodyFormat } from "@repo/api/src/types/comment-thread-dto";
import { ArtifactType, withDb } from "@repo/database";
import {
  type createCommittedTestOrganizationTracker,
  createTestUser,
} from "@/__tests__/utils/db-helpers";

export async function createNotificationFixture(
  tracker: ReturnType<typeof createCommittedTestOrganizationTracker>,
  orgs: string[]
) {
  const organizationId = await tracker.create();
  orgs.push(organizationId);
  const actor = await createTestUser(organizationId);
  const recipient = await createTestUser(organizationId);
  const artifact = await withDb((db) =>
    db.artifact.create({
      data: {
        organizationId,
        type: ArtifactType.BRANCH,
        name: "notification fixture",
        status: BranchStatus.Open,
      },
    })
  );
  const thread = await withDb((db) =>
    db.commentThread.create({
      data: {
        organizationId,
        artifactId: artifact.id,
        source: ThreadSource.Native,
      },
    })
  );
  const f = {
    organizationId,
    artifactId: artifact.id,
    threadId: thread.id,
    actorId: actor.id,
    recipientId: recipient.id,
    scope: { organizationId, artifactId: artifact.id },
  };
  return { ...f, commentId: (await addComment(f, actor.id)).id };
}
export async function addComment(
  f: { threadId: string },
  authorId: string,
  createdAt?: Date
) {
  return await withDb((db) =>
    db.comment.create({
      data: {
        threadId: f.threadId,
        authorId,
        ...(createdAt ? { createdAt } : {}),
        body: { type: "doc", content: [] },
        bodyFormat: CommentBodyFormat.RichV1,
        plainText: "hello",
      },
    })
  );
}
export function rows(organizationId: string) {
  return withDb((db) =>
    db.notification.findMany({ where: { organizationId } })
  );
}
