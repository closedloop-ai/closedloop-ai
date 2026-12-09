"use client";

import type { CollectionCapabilities } from "@repo/api/src/types/comment-capabilities";
import type {
  CommentDto,
  CommentThreadDto,
} from "@repo/api/src/types/comment-thread-dto";
import { PersonAvatar } from "@repo/design-system/components/ui/person-avatar";
import { cn } from "@repo/design-system/lib/utils";
import { type ReactNode, useState } from "react";
import { mentionRangesField } from "../../lib/mentions";
import {
  CommentAttachmentList,
  useEditAttachments,
} from "./comments-pane-attachments";
import {
  type CommentsPaneRenderComposer,
  CommentsPaneScopedComposer,
} from "./comments-pane-composer";
import type {
  CommentsPaneCallbacks,
  CommentsPaneContentProps,
} from "./comments-pane-contract";
import { type CommentsPaneDrafts, editDraftKey } from "./comments-pane-model";
import { CommentReactions } from "./comments-pane-reactions";
import type { SubmitWrite } from "./use-pending-submissions";

const INITIALS_SPLIT = /[\s-]+/;

export type CardContext = {
  callbacks: CommentsPaneCallbacks;
  capabilities: CollectionCapabilities;
  commentHref?: CommentsPaneContentProps["commentHref"];
  drafts: CommentsPaneDrafts;
  formatTimestamp: (iso: string) => string;
  isPending: (key: string) => boolean;
  reactorName?: (userId: string) => string;
  renderBody?: (body: string, comment: CommentDto) => ReactNode;
  renderCommentProvenance?: (
    comment: CommentDto,
    thread: CommentThreadDto
  ) => ReactNode;
  renderComposer?: CommentsPaneRenderComposer;
  submit: SubmitWrite;
};

export const ACTION_ONLY = { clearDraft: false } as const;

export type EditState = ReturnType<typeof useEditState>;

export function CommentContent({
  canEdit,
  comment,
  ctx,
  editing,
}: Readonly<{
  canEdit: boolean;
  comment: CommentDto;
  ctx: CardContext;
  editing: EditState;
}>) {
  const isEditing = editing.open && canEdit;
  return (
    <>
      {isEditing ? (
        <EditComposer comment={comment} ctx={ctx} editing={editing} />
      ) : (
        <div className="whitespace-pre-wrap break-words text-sm">
          {ctx.renderBody?.(comment.body, comment) ?? comment.body}
        </div>
      )}
      {isEditing && ctx.capabilities.attach ? null : (
        <CommentAttachmentList
          attachments={comment.attachments}
          isPending={ctx.isPending}
          onOpen={ctx.callbacks.onOpenAttachment}
          previewUrl={ctx.callbacks.attachmentPreviewUrl}
          submit={ctx.submit}
        />
      )}
      {isEditing ? null : <CommentReactions comment={comment} ctx={ctx} />}
    </>
  );
}

function EditComposer({
  comment,
  ctx,
  editing,
}: Readonly<{
  comment: CommentDto;
  ctx: CardContext;
  editing: EditState;
}>) {
  const key = editDraftKey(comment.id);
  const files = useEditAttachments(
    comment.attachments,
    ctx.capabilities.attach
  );
  return (
    <CommentsPaneScopedComposer
      ariaLabel="Edit comment"
      {...scopedComposerContext(ctx, key)}
      afterField={files.staged}
      initialMentionRanges={comment.mentionRanges}
      initialMentions={comment.mentions}
      leadingActions={files.control}
      onCancel={() => {
        ctx.callbacks.onDraftChange(key, null);
        editing.stop();
      }}
      onSubmit={({ body, mentions, mentionRanges }) =>
        ctx.submit(key, async () => {
          await ctx.callbacks.onEdit?.(comment.id, {
            body,
            expectedRevision: ctx.drafts[key]?.baseRevision ?? comment.revision,
            ...(mentions ? { mentions } : {}),
            ...mentionRangesField(mentionRanges),
            ...files.edits,
          });
          editing.stop();
        })
      }
      placeholder="Edit comment"
      submitLabel="Save"
      value={ctx.drafts[key]?.body ?? comment.body}
    />
  );
}

export function scopedComposerContext(ctx: CardContext, draftKey: string) {
  return {
    draft: ctx.drafts[draftKey],
    draftKey,
    isPending: ctx.isPending(draftKey),
    onDraftChange: ctx.callbacks.onDraftChange,
    renderComposer: ctx.renderComposer,
  };
}

export function useEditState(comment: CommentDto, ctx: CardContext) {
  const [open, setOpen] = useState(false);
  const key = editDraftKey(comment.id);
  const hasDraft = ctx.drafts[key] !== undefined;
  return {
    open: open || hasDraft,
    start: () => {
      ctx.callbacks.onDraftChange(key, {
        body: comment.body,
        baseRevision: comment.revision,
      });
      setOpen(true);
    },
    stop: () => setOpen(false),
  };
}

export function CommentAvatar({
  comment,
  compact = false,
}: Readonly<{ comment: CommentDto; compact?: boolean }>) {
  const name = comment.author.name ?? "";
  return (
    <PersonAvatar
      avatarUrl={comment.author.avatarUrl}
      className={cn("shrink-0", compact ? "size-6" : "size-7")}
      fallbackClassName="text-xs"
      initials={initials(name)}
      name={name}
    />
  );
}

function initials(name: string): string {
  const parts = name.split(INITIALS_SPLIT).filter(Boolean);
  return (
    parts
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase() ?? "")
      .join("") || "?"
  );
}
