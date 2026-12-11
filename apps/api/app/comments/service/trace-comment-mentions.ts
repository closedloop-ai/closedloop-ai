import type { MentionRange } from "@repo/api/src/types/comment-mention-range";
import type { TransactionClient } from "@repo/database";
import {
  extractBodyMentions,
  type MentionRangeMember,
  resolveMentionRanges,
} from "@/app/comments/mention-body";

export async function readPersistedCommentMentions(
  tx: TransactionClient,
  commentId: string
): Promise<string[]> {
  const existing = await tx.comment.findUnique({
    where: { id: commentId },
    select: { body: true },
  });
  return existing ? extractBodyMentions(existing.body) : [];
}

export async function scopeMentionsToOrg(
  tx: TransactionClient,
  organizationId: string,
  mentions: readonly string[] | undefined,
  ranges?: readonly MentionRange[]
): Promise<{ mentions: string[]; members: MentionRangeMember[] }> {
  const requested = [
    ...new Set([
      ...(mentions ?? []),
      ...(ranges ?? []).map((range) => range.userId),
    ]),
  ];
  if (requested.length === 0) {
    return { mentions: [], members: [] };
  }
  const members = await tx.user.findMany({
    where: {
      organizationId,
      active: true,
      id: { in: requested },
    },
    select: { id: true, firstName: true, lastName: true, email: true },
  });
  const allowed = new Set(members.map((member) => member.id));
  return {
    mentions: requested.filter((id) => allowed.has(id)),
    members,
  };
}

export async function resolveCommentMentions(
  tx: TransactionClient,
  input: {
    organizationId: string;
    artifactId: string;
    body: string;
    mentions: readonly string[] | undefined;
    mentionRanges: readonly MentionRange[] | undefined;
  }
): Promise<{ mentions: string[]; ranges: MentionRange[] }> {
  const scoped = await scopeMentionsToOrg(
    tx,
    input.organizationId,
    input.mentions,
    input.mentionRanges
  );
  const ranges = resolveMentionRanges({
    body: input.body,
    mentions: scoped.mentions,
    ranges: input.mentionRanges,
    members: scoped.members,
    logContext: {
      organizationId: input.organizationId,
      artifactId: input.artifactId,
    },
  });
  const named = new Set(input.mentions ?? []);
  const kept = new Set(ranges.map((range) => range.userId));
  return {
    mentions: scoped.mentions.filter((id) => named.has(id) || kept.has(id)),
    ranges,
  };
}
