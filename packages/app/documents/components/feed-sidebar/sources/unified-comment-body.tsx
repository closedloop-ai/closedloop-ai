"use client";

import "@repo/collaboration/client/mentions.css";

import type { MentionRange } from "@repo/api/src/types/comment-mention-range";
import type { CardContext } from "@repo/app/shared/components/comments/comments-pane-comment-parts";
import {
  type MentionUser,
  resolveMentionLabel,
  segmentCommentMentionRanges,
  segmentCommentMentions,
} from "@repo/app/shared/lib/mentions";
import { useOrganizationUsers } from "@repo/app/users/hooks/use-users";
import { useMemo } from "react";

type RenderCommentBody = NonNullable<CardContext["renderBody"]>;

export function useCommentMentionBody(): RenderCommentBody | undefined {
  const { data: members } = useOrganizationUsers();
  return useMemo(() => {
    if (!members) {
      return undefined;
    }
    const usersById = new Map<string, MentionUser>(
      members.map((member) => [member.id, member])
    );
    return (body, comment) => (
      <CommentMentionBody
        body={body}
        mentionIds={comment.mentions}
        mentionRanges={comment.mentionRanges}
        usersById={usersById}
      />
    );
  }, [members]);
}

function CommentMentionBody({
  body,
  mentionIds,
  mentionRanges,
  usersById,
}: Readonly<{
  body: string;
  mentionIds: readonly string[];
  mentionRanges: readonly MentionRange[] | undefined;
  usersById: ReadonlyMap<string, MentionUser>;
}>) {
  const segments = mentionRanges
    ? segmentCommentMentionRanges(body, mentionRanges)
    : segmentCommentMentions(body, mentionIds, usersById);
  let mentionCount = 0;
  return segments.map((segment) => {
    if (segment.kind === "text") {
      return segment.text;
    }
    mentionCount += 1;
    return (
      <span
        className="lb-root lb-mention lb-tiptap-mention"
        key={`${segment.userId}-${mentionCount}`}
      >
        <span className="lb-mention-symbol">@</span>
        <span className="lb-name lb-user">
          {segment.text ?? resolveMentionLabel(segment.userId, usersById)}
        </span>
      </span>
    );
  });
}
