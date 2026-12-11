"use client";

import { ThreadStatus } from "@repo/api/src/types/comment";
import type { MentionRange } from "@repo/api/src/types/comment-mention-range";
import type {
  CommentThreadDto,
  EditCommentRequest,
} from "@repo/api/src/types/comment-thread-dto";
import { Button } from "@repo/design-system/components/ui/button";
import { cn } from "@repo/design-system/lib/utils";
import { CheckIcon } from "lucide-react";
import { useEffect, useRef } from "react";
import type { MentionUser } from "../../../shared/lib/mentions";
import { OrgMentionComposer } from "../../../users/components/org-mention-composer";
import type { InboxCopy } from "../../lib/inbox-copy";
import { InboxThreadComment } from "./inbox-thread-comment";

const MAX_VISIBLE_COMMENTS = 4;

export type InboxReplyPayload = {
  body: string;
  mentions: string[];
  mentionRanges: MentionRange[];
};

export type InboxRowExpansion = {
  thread: CommentThreadDto | null;
  usersById: ReadonlyMap<string, MentionUser>;
  newCommentIds: ReadonlySet<string>;
  onReply: (reply: InboxReplyPayload) => Promise<unknown>;
  replying: boolean;
  onEditComment: (
    commentId: string,
    request: EditCommentRequest
  ) => Promise<unknown>;
  onDeleteComment: (commentId: string) => void;
  onResolve: () => void;
  onReopen: () => void;
  onUnsubscribe: () => void;
};

export function InboxThreadComments({
  copy,
  thread,
  usersById,
  newCommentIds,
  onEditComment,
  onDeleteComment,
}: {
  copy: Pick<InboxCopy, "actions">;
  thread: CommentThreadDto;
  usersById: ReadonlyMap<string, MentionUser>;
  newCommentIds: ReadonlySet<string>;
  onEditComment: InboxRowExpansion["onEditComment"];
  onDeleteComment: InboxRowExpansion["onDeleteComment"];
}) {
  const count = thread.comments.length;
  const scrolls = count > MAX_VISIBLE_COMMENTS;
  const list = useRef<HTMLOListElement>(null);
  useEffect(() => {
    const element = list.current;
    if (count > MAX_VISIBLE_COMMENTS && element) {
      element.scrollTop = element.scrollHeight;
    }
  }, [count]);
  return (
    <ol
      className={cn(
        "space-y-4 px-4 pt-4",
        scrolls && "max-h-64 overflow-y-auto overscroll-contain"
      )}
      data-testid="inbox-thread"
      ref={list}
      tabIndex={scrolls ? 0 : undefined}
    >
      {thread.comments.map((comment) => (
        <InboxThreadComment
          comment={comment}
          copy={copy}
          isNew={newCommentIds.has(comment.id)}
          key={comment.id}
          onDelete={onDeleteComment}
          onEdit={onEditComment}
          usersById={usersById}
        />
      ))}
    </ol>
  );
}

export function InboxThreadComposer({
  copy,
  thread,
  expansion,
}: {
  copy: Pick<InboxCopy, "actions" | "subscriptions">;
  thread: CommentThreadDto;
  expansion: Pick<
    InboxRowExpansion,
    "onReply" | "replying" | "onResolve" | "onReopen" | "onUnsubscribe"
  >;
}) {
  const resolved = thread.status === ThreadStatus.Resolved;
  if (resolved) {
    return (
      <div className="mt-4 flex items-center justify-between gap-2 border-t p-3 text-muted-foreground text-sm">
        <span>{copy.actions.resolvedNote}</span>
        <div className="flex items-center gap-1">
          <Button onClick={expansion.onUnsubscribe} size="sm" variant="ghost">
            {copy.subscriptions.unsubscribeThread}
          </Button>
          {thread.permissions.canReopen ? (
            <Button onClick={expansion.onReopen} size="sm" variant="outline">
              {copy.actions.reopen}
            </Button>
          ) : null}
        </div>
      </div>
    );
  }
  return (
    <div className="mt-4 border-t p-3">
      <OrgMentionComposer
        ariaLabel={copy.actions.reply}
        isPending={expansion.replying}
        leadingActions={
          <>
            <Button onClick={expansion.onResolve} size="sm" variant="ghost">
              <CheckIcon />
              {copy.actions.resolve}
            </Button>
            <Button onClick={expansion.onUnsubscribe} size="sm" variant="ghost">
              {copy.subscriptions.unsubscribeThread}
            </Button>
          </>
        }
        onSubmit={(reply) => expansion.onReply(reply)}
        placeholder={copy.actions.replyPlaceholder}
        submitLabel={copy.actions.reply}
      />
    </div>
  );
}
