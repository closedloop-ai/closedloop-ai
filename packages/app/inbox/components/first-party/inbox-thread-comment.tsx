"use client";

import type {
  CommentDto,
  EditCommentRequest,
} from "@repo/api/src/types/comment-thread-dto";
import { Button } from "@repo/design-system/components/ui/button";
import { PersonAvatar } from "@repo/design-system/components/ui/person-avatar";
import { PencilIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";
import { formatDateTimeOrFallback } from "../../../shared/lib/date-utils";
import {
  type MentionUser,
  mentionRangesField,
  resolveMentionLabel,
  seedMentionsFromIds,
  segmentCommentMentionRanges,
  segmentCommentMentions,
} from "../../../shared/lib/mentions";
import { OrgMentionComposer } from "../../../users/components/org-mention-composer";
import type { InboxCopy } from "../../lib/inbox-copy";

export function InboxThreadComment({
  comment,
  copy,
  isNew,
  usersById,
  onEdit,
  onDelete,
}: {
  comment: CommentDto;
  copy: Pick<InboxCopy, "actions">;
  isNew: boolean;
  usersById: ReadonlyMap<string, MentionUser>;
  onEdit: (commentId: string, request: EditCommentRequest) => Promise<unknown>;
  onDelete: (commentId: string) => void;
}) {
  const [editRevision, setEditRevision] = useState<number | null>(null);
  const editing = editRevision !== null;
  return (
    <li className="group/comment">
      <div className="flex min-w-0 items-center gap-3">
        <span className="relative shrink-0">
          <PersonAvatar
            className="size-7"
            decorative
            fallbackClassName="text-xs"
            name={comment.author.name ?? ""}
          />
          {isNew ? (
            <>
              <span
                aria-hidden="true"
                className="absolute -top-0.5 -right-0.5 size-2.5 rounded-full border-2 border-background bg-primary"
              />
              <span className="sr-only">Unread</span>
            </>
          ) : null}
        </span>
        <div className="min-w-0 flex-1">
          <div className="truncate font-medium text-sm">
            {comment.author.name}
          </div>
          <time
            className="block text-muted-foreground text-xs"
            dateTime={comment.createdAt}
          >
            {formatDateTimeOrFallback(comment.createdAt)}
          </time>
        </div>
        {editing ? null : (
          <div className="flex shrink-0 items-center">
            {comment.permissions.canEdit ? (
              <Button
                aria-label={copy.actions.editComment}
                onClick={() => setEditRevision(comment.revision)}
                size="icon-sm"
                variant="ghost"
              >
                <PencilIcon />
              </Button>
            ) : null}
            {comment.permissions.canDelete ? (
              <Button
                aria-label={copy.actions.delete}
                onClick={() => onDelete(comment.id)}
                size="icon-sm"
                variant="ghost"
              >
                <Trash2Icon />
              </Button>
            ) : null}
          </div>
        )}
      </div>
      {editing ? (
        <div className="mt-2 pl-10">
          <OrgMentionComposer
            autoFocus
            cancelLabel={copy.actions.cancelEdit}
            defaultValue={comment.body}
            initialMentionRanges={comment.mentionRanges}
            initialMentions={seedMentionsFromIds(comment.mentions, usersById)}
            onCancel={() => setEditRevision(null)}
            onSubmit={({ mentionRanges, ...payload }) =>
              onEdit(comment.id, {
                ...payload,
                ...mentionRangesField(mentionRanges),
                expectedRevision: editRevision,
              }).then(() => setEditRevision(null))
            }
            placeholder={copy.actions.editComment}
            submitLabel={copy.actions.saveEdit}
          />
        </div>
      ) : (
        <p className="mt-1 whitespace-pre-wrap pl-10 text-base leading-5">
          <CommentBody comment={comment} usersById={usersById} />
        </p>
      )}
    </li>
  );
}

function CommentBody({
  comment,
  usersById,
}: {
  comment: CommentDto;
  usersById: ReadonlyMap<string, MentionUser>;
}) {
  const segments = comment.mentionRanges
    ? segmentCommentMentionRanges(comment.body, comment.mentionRanges)
    : segmentCommentMentions(comment.body, comment.mentions, usersById);
  return segments.map((segment, index) =>
    segment.kind === "text" ? (
      segment.text
    ) : (
      <span
        className="rounded-sm bg-primary/10 px-0.5 font-medium text-primary"
        // biome-ignore lint/suspicious/noArrayIndexKey: positional segments
        key={`${segment.userId}-${index}`}
      >
        @{segment.text ?? resolveMentionLabel(segment.userId, usersById)}
      </span>
    )
  );
}
