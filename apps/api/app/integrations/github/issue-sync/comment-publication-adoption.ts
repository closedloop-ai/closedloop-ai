import type { Prisma } from "@repo/database";
import { readIssueCommentPublicationIdentity } from "@repo/github/issue-publication-body";
import type { gitHubIssueCommentPayloadSchema } from "@repo/github/issues";
import type { z } from "zod";
import { parseJsonObject } from "@/lib/json-schema";

export async function adoptPendingIssueCommentPublication(
  db: Prisma.TransactionClient,
  organizationId: string,
  issueMirrorId: string,
  source: z.infer<typeof gitHubIssueCommentPayloadSchema>
) {
  const identity = readIssueCommentPublicationIdentity(source.body);
  if (!identity || identity.organizationId !== organizationId || !source.user) {
    return null;
  }
  await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`github-native-comment:${organizationId}:${identity.commentId}`},0::bigint))`;
  const pending = await db.gitHubIssueCommentMirror.findFirst({
    where: {
      organizationId,
      issueMirrorId,
      commentId: identity.commentId,
      providerId: null,
    },
    include: { comment: true },
  });
  const publication = parseJsonObject(pending?.source);
  if (
    !pending ||
    publication?.createAttempted !== true ||
    publication.githubUserId !== String(source.user.id) ||
    typeof publication.actorId !== "string" ||
    pending.comment.authorId !== publication.actorId
  ) {
    return null;
  }
  const actor = await db.user.findFirst({
    where: { id: publication.actorId, organizationId, active: true },
    select: { id: true },
  });
  if (!actor) {
    return null;
  }
  const bound = await db.gitHubIssueCommentMirror.updateMany({
    where: { id: pending.id, organizationId, issueMirrorId, providerId: null },
    data: {
      providerId: String(source.id),
      providerNodeId: source.node_id,
      url: source.html_url,
    },
  });
  return bound.count ? pending : null;
}
