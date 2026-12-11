import { randomUUID } from "node:crypto";
import { CommentAnchorKind } from "@repo/api/src/types/comment-anchor-kind";
import type { CreateCommentThreadRequest } from "@repo/api/src/types/comment-thread-dto";
import { withDb } from "@repo/database";
import { commentTraceAnchor } from "@/__tests__/support/comments/comment-service.test-fixtures";
import { drainUntilQuiescent } from "@/__tests__/support/stored-values/drain-until-quiescent";
import {
  createEligibleBranch,
  createLegacySession,
} from "@/__tests__/support/trace-comments/legacy-route.test-fixtures";
import { commentsService } from "@/app/comments/service";

type ReceiptWorld = { organizationId: string; userId: string };

export const DOCUMENT_THREAD_ANCHOR = {
  kind: CommentAnchorKind.Artifact,
} as const;

export async function seedReceiptSession(world: ReceiptWorld): Promise<string> {
  const suffix = randomUUID().slice(0, 8);
  const session = await withDb((db) =>
    createLegacySession(db, world.organizationId, world.userId, {
      name: `receipt-session-${suffix}`,
      externalSessionId: `receipt-session-${suffix}`,
    })
  );
  return session.artifactId;
}

export async function seedReceiptBranch(world: ReceiptWorld): Promise<string> {
  const branchArtifactId = await withDb((db) =>
    createEligibleBranch(
      db,
      world.organizationId,
      world.userId,
      randomUUID().slice(0, 8)
    )
  );
  await drainUntilQuiescent();
  return branchArtifactId;
}

export async function seedReceiptThread(
  world: ReceiptWorld,
  artifactId: string,
  anchor: CreateCommentThreadRequest["anchor"] = commentTraceAnchor(1)
): Promise<{ threadId: string; rootCommentId: string }> {
  const created = await commentsService.createArtifactCommentThread({
    viewer: { organizationId: world.organizationId, userId: world.userId },
    artifactId,
    request: { anchor, body: "seeded root", clientId: randomUUID() },
  });
  const rootCommentId = created.ok ? created.value.comments[0]?.id : undefined;
  if (!(created.ok && rootCommentId)) {
    throw new Error("Failed to seed the ISS-12552 comment thread");
  }
  return { threadId: created.value.id, rootCommentId };
}
