"use client";

import {
  type CommentDto,
  type CommentReactionDto,
  CommentReactionEmoji,
  commentReactionEmojiSchema,
} from "@repo/api/src/types/comment-thread-dto";
import { Button } from "@repo/design-system/components/ui/button";
import { Chip } from "@repo/design-system/components/ui/chip";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@repo/design-system/components/ui/popover";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@repo/design-system/components/ui/tooltip";
import { cn } from "@repo/design-system/lib/utils";
import { SmilePlusIcon } from "lucide-react";
import { type ReactNode, useState } from "react";
import {
  ADD_REACTION_LABEL,
  reactionDescription,
  reactionListDescription,
} from "./comment-control-labels";
import type { CardContext } from "./comments-pane-comment-parts";
import { IconAction } from "./comments-pane-icon-action";
import { reactionActionKey } from "./comments-pane-model";

const REACTION_CHOICES = Object.values(CommentReactionEmoji);

const REACTED_CLASS =
  "bg-primary/10 text-primary [button&]:hover:bg-primary/10";

export function CommentReactions({
  comment,
  ctx,
}: Readonly<{ comment: CommentDto; ctx: CardContext }>) {
  const reactions = comment.reactions ?? [];
  const reacting = reactingFor(comment, ctx);
  if (reactions.length === 0) {
    return null;
  }
  return (
    <div
      className="mt-1.5 flex flex-wrap items-center gap-1"
      data-comment-control
    >
      {reactions.map((reaction) => (
        <ReactionChip
          canReact={reacting !== null}
          isPending={(emoji) =>
            ctx.isPending(reactionActionKey(comment.id, emoji))
          }
          key={reaction.emoji}
          onToggle={(emoji) => reacting?.toggle(emoji)}
          reaction={reaction}
          reactorName={ctx.reactorName}
        />
      ))}
      {reacting ? (
        <ReactionPicker
          reacting={reacting}
          trigger={
            <IconAction className="size-6" label={ADD_REACTION_LABEL}>
              <SmilePlusIcon aria-hidden className="size-3.5" />
            </IconAction>
          }
        />
      ) : null}
    </div>
  );
}

export function AddReactionAction({
  comment,
  ctx,
}: Readonly<{ comment: CommentDto; ctx: CardContext }>) {
  const reacting = reactingFor(comment, ctx);
  if (!reacting) {
    return null;
  }
  return (
    <ReactionPicker
      reacting={reacting}
      trigger={
        <IconAction label={ADD_REACTION_LABEL}>
          <SmilePlusIcon aria-hidden className="size-3.5" />
        </IconAction>
      }
    />
  );
}

type Reacting = {
  toggle: (emoji: CommentReactionEmoji) => void;
  viewerReacted: (emoji: string) => boolean;
};

function reactingFor(comment: CommentDto, ctx: CardContext): Reacting | null {
  const { onToggleReaction } = ctx.callbacks;
  if (!(ctx.capabilities.react && onToggleReaction)) {
    return null;
  }
  const reactions = comment.reactions ?? [];
  const viewerReacted = (emoji: string) =>
    reactions.some(
      (reaction) => reaction.emoji === emoji && reaction.viewerReacted
    );
  return {
    viewerReacted,
    toggle: (emoji) => {
      const reacted = viewerReacted(emoji);
      ctx.submit(
        reactionActionKey(comment.id, emoji),
        () => onToggleReaction({ commentId: comment.id, emoji, reacted }),
        { clearDraft: false }
      );
    },
  };
}

function ReactionChip({
  reactorName,
  ...props
}: Readonly<ReactionChipProps & { reactorName?: (userId: string) => string }>) {
  const chip = reactionChip(props);
  if (!reactorName) {
    return chip;
  }
  const { emoji, userIds } = props.reaction;
  return (
    <Tooltip>
      <TooltipTrigger asChild>{chip}</TooltipTrigger>
      <TooltipContent className="max-w-xs">
        {reactionListDescription(userIds.map(reactorName), emoji)}
      </TooltipContent>
    </Tooltip>
  );
}

type ReactionChipProps = {
  canReact: boolean;
  isPending: (emoji: CommentReactionEmoji) => boolean;
  onToggle: (emoji: CommentReactionEmoji) => void;
  reaction: CommentReactionDto;
};

function reactionChip({
  canReact,
  isPending,
  onToggle,
  reaction,
}: Readonly<ReactionChipProps>) {
  const count = reaction.userIds.length;
  const choice = commentReactionEmojiSchema.safeParse(reaction.emoji);
  const variant = reaction.viewerReacted ? "accent" : "muted";
  const toggleable = canReact && choice.success;
  const content = (
    <>
      <span aria-hidden={toggleable || undefined} className="text-sm">
        {reaction.emoji}
      </span>
      <span aria-hidden={toggleable || undefined} className="tabular-nums">
        {count}
      </span>
    </>
  );
  if (!(canReact && choice.success)) {
    return <Chip variant={variant}>{content}</Chip>;
  }
  const emoji = choice.data;
  return (
    <Chip
      asChild
      className={reaction.viewerReacted ? REACTED_CLASS : undefined}
      interactive
      variant={variant}
    >
      <button
        aria-label={reactionDescription(reaction.emoji, count)}
        aria-pressed={reaction.viewerReacted}
        disabled={isPending(emoji)}
        onClick={(event) => {
          event.stopPropagation();
          onToggle(emoji);
        }}
        type="button"
      >
        {content}
      </button>
    </Chip>
  );
}

function ReactionPicker({
  reacting,
  trigger,
}: Readonly<{ reacting: Reacting; trigger: ReactNode }>) {
  const [open, setOpen] = useState(false);
  return (
    <Popover onOpenChange={setOpen} open={open}>
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      <PopoverContent
        align="start"
        className="flex w-auto gap-0.5 p-1"
        data-comment-control
      >
        {REACTION_CHOICES.map((emoji) => {
          const reacted = reacting.viewerReacted(emoji);
          return (
            <Button
              aria-pressed={reacted}
              className={cn("text-base", reacted && REACTED_CLASS)}
              key={emoji}
              onClick={(event) => {
                event.stopPropagation();
                setOpen(false);
                reacting.toggle(emoji);
              }}
              size="icon-sm"
              type="button"
              variant="ghost"
            >
              {emoji}
            </Button>
          );
        })}
      </PopoverContent>
    </Popover>
  );
}
