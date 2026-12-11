"use client";

import { ThreadSource, ThreadStatus } from "@repo/api/src/types/comment";
import {
  type CommentDto,
  CommentSyncStatus,
  type CommentThreadDto,
} from "@repo/api/src/types/comment-thread-dto";
import { SyncAbandonedNotice } from "@repo/app/shared/trace-comments/sync-abandoned-notice";
import { Badge } from "@repo/design-system/components/ui/badge";
import { Chip } from "@repo/design-system/components/ui/chip";
import {
  CommentThreadCard,
  CommentThreadMain,
  CommentThreadReplies,
  CommentThreadReplyRow,
} from "@repo/design-system/components/ui/comment-thread";
import { cn } from "@repo/design-system/lib/utils";
import {
  CheckCircle2Icon,
  CheckIcon,
  CornerUpLeftIcon,
  PencilIcon,
  Trash2Icon,
} from "lucide-react";
import { type Ref, useState } from "react";
import { mentionRangesField } from "../../lib/mentions";
import { useComposerAttachments } from "./comments-pane-attachments";
import {
  ACTION_ONLY,
  type CardContext,
  CommentAvatar,
  CommentContent,
  scopedComposerContext,
  useEditState,
} from "./comments-pane-comment-parts";
import { CommentsPaneScopedComposer } from "./comments-pane-composer";
import { CopyCommentLinkAction } from "./comments-pane-copy-link-action";
import {
  COMMENT_ACTIONS_CLASS,
  CommentAuthorInset,
  CommentHeaderRow,
} from "./comments-pane-header-row";
import { IconAction } from "./comments-pane-icon-action";
import {
  type CommentsPaneAnchorStateLabels,
  commentAffordances,
  deleteActionKey,
  reopenActionKey,
  replyDraftKey,
  resolveActionKey,
  retrySyncActionKey,
  threadAffordances,
} from "./comments-pane-model";
import { AddReactionAction } from "./comments-pane-reactions";
import { CommentsPaneThreadAnchor } from "./comments-pane-thread-anchor";
import { ExternalSyncIndicator } from "./external-sync-indicator";

export type CommentsPaneThreadCardProps = CardContext & {
  addressedReplyId?: string | null;
  addressedReplyRef?: Ref<HTMLDivElement>;
  anchorActive: boolean;
  anchorStateLabels: CommentsPaneAnchorStateLabels;
  elementRef?: (element: HTMLElement | null) => void;
  revealable: boolean;
  selected: boolean;
  thread: CommentThreadDto;
};

export function CommentsPaneThreadCard({
  addressedReplyId,
  addressedReplyRef,
  anchorActive,
  anchorStateLabels,
  elementRef,
  revealable,
  selected,
  thread,
  ...ctx
}: Readonly<CommentsPaneThreadCardProps>) {
  const { callbacks, drafts } = ctx;
  const [root, ...replies] = thread.comments;
  const affordances = threadAffordances(ctx.capabilities, thread);
  const replyKey = replyDraftKey(thread.id);
  const [replyOpen, setReplyOpen] = useState(false);
  const canReply = affordances.reply && Boolean(callbacks.onReply);
  const showReply = canReply && (replyOpen || Boolean(drafts[replyKey]?.body));
  const replyFiles = useComposerAttachments(ctx.capabilities.attach);
  const select = () => callbacks.onSelectThread?.(thread.id);
  const highlighted = selected || anchorActive;
  const cancelReply = () => {
    callbacks.onDraftChange(replyKey, null);
    replyFiles.clear();
    setReplyOpen(false);
  };

  return (
    <div data-thread-id={thread.id} ref={elementRef}>
      <CommentThreadCard
        aria-current={selected ? "true" : undefined}
        className={highlighted ? "border-primary/50" : "bg-card"}
        data-anchor-active={anchorActive ? "true" : undefined}
        data-anchor-state={thread.anchorState ?? undefined}
        data-sync-state={thread.sync?.state}
        data-thread-status={thread.status}
        interactive={Boolean(callbacks.onSelectThread)}
        onClick={(event) => {
          if (
            event.target instanceof Element &&
            (event.target.closest("[data-comment-control]") ||
              !event.currentTarget.contains(event.target))
          ) {
            return;
          }
          select();
        }}
        onKeyDown={(event) => {
          if (
            event.target === event.currentTarget &&
            (event.key === "Enter" || event.key === " ")
          ) {
            event.preventDefault();
            select();
          }
        }}
        role="group"
        selected={highlighted}
        tabIndex={callbacks.onSelectThread ? 0 : undefined}
      >
        <CommentsPaneThreadAnchor
          anchorStateLabels={anchorStateLabels}
          onReveal={
            revealable && callbacks.onRevealAnchor
              ? () => callbacks.onRevealAnchor?.(thread)
              : undefined
          }
          thread={thread}
        />
        {root ? (
          <RootComment
            affordances={affordances}
            comment={root}
            ctx={ctx}
            onOpenReply={() => setReplyOpen(true)}
            showReplyAction={canReply && !showReply}
            thread={thread}
          />
        ) : null}
        {replies.length > 0 ? (
          <CommentThreadReplies>
            {replies.map((reply) => (
              <div
                aria-current={
                  reply.id === addressedReplyId ? "true" : undefined
                }
                data-comment-id={reply.id}
                key={reply.id}
                ref={
                  reply.id === addressedReplyId ? addressedReplyRef : undefined
                }
              >
                <ReplyComment comment={reply} ctx={ctx} thread={thread} />
              </div>
            ))}
          </CommentThreadReplies>
        ) : null}
        {showReply ? (
          <CommentsPaneScopedComposer
            ariaLabel="Reply to comment"
            className="px-3 pb-3 sm:px-4"
            {...scopedComposerContext(ctx, replyKey)}
            afterField={replyFiles.staged}
            leadingActions={replyFiles.control}
            onCancel={cancelReply}
            onSubmit={({ body, mentions, mentionRanges }) =>
              ctx.submit(replyKey, async () => {
                const attachments = replyFiles.files;
                await callbacks.onReply?.(thread.id, {
                  body,
                  ...(mentions ? { mentions } : {}),
                  ...mentionRangesField(mentionRanges),
                  ...(attachments.length > 0 ? { attachments } : {}),
                });
                replyFiles.clear(attachments);
                setReplyOpen(false);
              })
            }
            placeholder="Reply..."
            submitLabel="Reply"
            value={drafts[replyKey]?.body ?? ""}
          />
        ) : null}
      </CommentThreadCard>
    </div>
  );
}

function RootComment({
  affordances,
  comment,
  ctx,
  onOpenReply,
  showReplyAction,
  thread,
}: Readonly<{
  affordances: ReturnType<typeof threadAffordances>;
  comment: CommentDto;
  ctx: CardContext;
  onOpenReply: () => void;
  showReplyAction: boolean;
  thread: CommentThreadDto;
}>) {
  const editing = useEditState(comment, ctx);
  const own = commentAffordances(ctx.capabilities, comment);
  const canEdit = own.edit && Boolean(ctx.callbacks.onEdit);
  const resolved = thread.status === ThreadStatus.Resolved;
  return (
    <CommentThreadMain
      avatar={null}
      content={
        <>
          <CommentHeaderRow
            actions={
              <RootActions
                affordances={affordances}
                canDelete={own.delete && Boolean(ctx.callbacks.onDelete)}
                canEdit={canEdit && !editing.open}
                comment={comment}
                ctx={ctx}
                onOpenReply={onOpenReply}
                onStartEdit={editing.start}
                resolved={resolved}
                showReplyAction={showReplyAction}
                threadId={thread.id}
              />
            }
            author={
              <span className="font-medium text-sm">
                {comment.author.name ?? "Unknown user"}
              </span>
            }
            avatar={<CommentAvatar comment={comment} />}
            inset={CommentAuthorInset.Root}
            metadata={
              <>
                <span className="text-muted-foreground text-xs">
                  {ctx.formatTimestamp(comment.createdAt)}
                </span>
                {resolved ? <Chip size="sm">Resolved</Chip> : null}
                <ThreadSyncState
                  affordances={affordances}
                  comment={comment}
                  ctx={ctx}
                  thread={thread}
                />
              </>
            }
          />
          <div
            className={cn("flex flex-col gap-2", CommentAuthorInset.Root.body)}
          >
            {thread.source === ThreadSource.Github ? (
              <ExternalSyncIndicator
                relationship={{
                  href: affordances.linkOut ?? undefined,
                  label: "GitHub",
                  provider: "github",
                }}
              />
            ) : null}
            {ctx.renderCommentProvenance?.(comment, thread)}
            <CommentContent
              canEdit={canEdit}
              comment={comment}
              ctx={ctx}
              editing={editing}
            />
          </div>
        </>
      }
    />
  );
}

function RootActions({
  affordances,
  canDelete,
  canEdit,
  comment,
  ctx,
  onOpenReply,
  onStartEdit,
  resolved,
  showReplyAction,
  threadId,
}: Readonly<{
  affordances: ReturnType<typeof threadAffordances>;
  canDelete: boolean;
  canEdit: boolean;
  comment: CommentDto;
  ctx: CardContext;
  onOpenReply: () => void;
  onStartEdit: () => void;
  resolved: boolean;
  showReplyAction: boolean;
  threadId: string;
}>) {
  const { callbacks, isPending, submit } = ctx;
  const canToggle = resolved
    ? affordances.reopen && Boolean(callbacks.onReopen)
    : affordances.resolve && Boolean(callbacks.onResolve);
  const toggleKey = resolved
    ? reopenActionKey(threadId)
    : resolveActionKey(threadId);
  const commentId = comment.id;
  const deleteKey = deleteActionKey(commentId);
  return (
    <div className={COMMENT_ACTIONS_CLASS} data-comment-control>
      <AddReactionAction comment={comment} ctx={ctx} />
      {canToggle ? (
        <IconAction
          disabled={isPending(toggleKey)}
          label={resolved ? "Reopen comment" : "Resolve comment"}
          onClick={() =>
            submit(
              toggleKey,
              () =>
                resolved
                  ? callbacks.onReopen?.(threadId)
                  : callbacks.onResolve?.(threadId),
              ACTION_ONLY
            )
          }
        >
          {resolved ? (
            <CheckCircle2Icon aria-hidden className="size-3.5 text-success" />
          ) : (
            <CheckIcon aria-hidden className="size-3.5" />
          )}
        </IconAction>
      ) : null}
      {canEdit ? (
        <IconAction label="Edit comment" onClick={onStartEdit}>
          <PencilIcon aria-hidden className="size-3.5" />
        </IconAction>
      ) : null}
      {canDelete ? (
        <IconAction
          disabled={isPending(deleteKey)}
          label="Delete thread"
          onClick={() =>
            submit(
              deleteKey,
              () => callbacks.onDelete?.({ commentId, threadId }),
              ACTION_ONLY
            )
          }
        >
          <Trash2Icon aria-hidden className="size-3.5" />
        </IconAction>
      ) : null}
      {showReplyAction ? (
        <IconAction label="Reply to comment" onClick={onOpenReply}>
          <CornerUpLeftIcon aria-hidden className="size-3.5" />
        </IconAction>
      ) : null}
      {ctx.commentHref ? (
        <CopyCommentLinkAction href={ctx.commentHref(threadId)} />
      ) : null}
    </div>
  );
}

function ReplyComment({
  comment,
  ctx,
  thread,
}: Readonly<{
  comment: CommentDto;
  ctx: CardContext;
  thread: CommentThreadDto;
}>) {
  const threadId = thread.id;
  const editing = useEditState(comment, ctx);
  const own = commentAffordances(ctx.capabilities, comment);
  const canEdit = own.edit && Boolean(ctx.callbacks.onEdit);
  const canDelete = own.delete && Boolean(ctx.callbacks.onDelete);
  const deleteKey = deleteActionKey(comment.id);
  return (
    <CommentThreadReplyRow
      avatar={null}
      body={
        <div
          className={cn("flex flex-col gap-1", CommentAuthorInset.Reply.body)}
        >
          {ctx.renderCommentProvenance?.(comment, thread)}
          <CommentContent
            canEdit={canEdit}
            comment={comment}
            ctx={ctx}
            editing={editing}
          />
        </div>
      }
      header={
        <CommentHeaderRow
          actions={
            <div className={COMMENT_ACTIONS_CLASS} data-comment-control>
              <AddReactionAction comment={comment} ctx={ctx} />
              {canEdit && !editing.open ? (
                <IconAction label="Edit comment" onClick={editing.start}>
                  <PencilIcon aria-hidden className="size-3.5" />
                </IconAction>
              ) : null}
              {canDelete ? (
                <IconAction
                  disabled={ctx.isPending(deleteKey)}
                  label="Delete reply"
                  onClick={() =>
                    ctx.submit(
                      deleteKey,
                      () =>
                        ctx.callbacks.onDelete?.({
                          commentId: comment.id,
                          threadId,
                        }),
                      ACTION_ONLY
                    )
                  }
                >
                  <Trash2Icon aria-hidden className="size-3.5" />
                </IconAction>
              ) : null}
              {ctx.commentHref ? (
                <CopyCommentLinkAction
                  href={ctx.commentHref(threadId, comment.id)}
                />
              ) : null}
            </div>
          }
          author={
            <span className="font-medium text-xs">
              {comment.author.name ?? "Unknown user"}
            </span>
          }
          avatar={<CommentAvatar comment={comment} compact />}
          inset={CommentAuthorInset.Reply}
          metadata={
            <span className="text-muted-foreground text-xs">
              {ctx.formatTimestamp(comment.createdAt)}
            </span>
          }
        />
      }
    />
  );
}

function ThreadSyncState({
  affordances,
  comment,
  ctx,
  thread,
}: Readonly<{
  affordances: ReturnType<typeof threadAffordances>;
  comment: CommentDto;
  ctx: CardContext;
  thread: CommentThreadDto;
}>) {
  const state = thread.sync?.state;
  const { onRetrySync } = ctx.callbacks;
  if (state === CommentSyncStatus.Pending) {
    return (
      <Badge role="status" variant="muted">
        Pending
      </Badge>
    );
  }
  if (
    state !== CommentSyncStatus.Failed &&
    state !== CommentSyncStatus.Abandoned
  ) {
    return null;
  }
  return (
    <SyncAbandonedNotice
      commentId={thread.id}
      isAuthor={comment.permissions.canEdit}
      onRetrySync={
        affordances.retrySync && onRetrySync
          ? (threadId) =>
              ctx.submit(
                retrySyncActionKey(threadId),
                () => onRetrySync(threadId),
                ACTION_ONLY
              )
          : undefined
      }
    />
  );
}
