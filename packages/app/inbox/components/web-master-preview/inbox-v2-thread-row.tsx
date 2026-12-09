"use client";

import {
  Avatar,
  AvatarFallback,
  avatarInitial,
} from "@repo/design-system/components/ui/avatar";
import { Badge } from "@repo/design-system/components/ui/badge";
import { Button } from "@repo/design-system/components/ui/button";
import { CHIP_FOCUS_RING_CLASS } from "@repo/design-system/components/ui/chip";
import { Textarea } from "@repo/design-system/components/ui/textarea";
import { cn } from "@repo/design-system/lib/utils";
import {
  ArchiveIcon,
  BookmarkIcon,
  CheckIcon,
  MailIcon,
  MailOpenIcon,
  RotateCcwIcon,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import { getPrimaryThreadMessage } from "./inbox-v2-model";
import { artifactIcons, RowAction } from "./inbox-v2-preview";
import { InboxView, Reason, type Thread } from "./inbox-v2-threads";

export function ThreadRow({
  archived,
  bookmarked,
  highlight,
  onArchive,
  onBookmark,
  onRead,
  onReply,
  onResolve,
  onSelect,
  reasons,
  selected,
  showArtifact = true,
  thread,
  view,
}: {
  archived: boolean;
  bookmarked: boolean;
  highlight?: ReactNode;
  onArchive: () => void;
  onBookmark: () => void;
  onRead: () => void;
  onReply: (body: string) => void;
  onResolve: () => void;
  onSelect: () => void;
  reasons?: ReactNode;
  selected: boolean;
  showArtifact?: boolean;
  thread: Thread;
  view: InboxView;
}) {
  const ArtifactIcon = artifactIcons[thread.artifactType];
  const primaryMessage = getPrimaryThreadMessage(thread, selected);
  return (
    <article
      className={cn(
        "group relative mx-2 my-2 overflow-hidden rounded-lg border bg-card transition-colors",
        highlight && "border-warning/30 bg-warning/10",
        selected && "border-primary/40 bg-accent shadow-xs",
        thread.unread &&
          "before:absolute before:inset-y-0 before:left-0 before:w-0.5 before:bg-primary"
      )}
      data-highlight={highlight ? "true" : "false"}
      data-thread-id={thread.id}
      data-unread={thread.unread ? "true" : "false"}
    >
      <button
        aria-label={`Open comment by ${thread.author} on ${thread.artifactId}`}
        className={cn(
          "w-full px-3 py-3 text-left focus-visible:ring-inset",
          CHIP_FOCUS_RING_CLASS
        )}
        onClick={onSelect}
        type="button"
      >
        {highlight ? <span className="mb-2 flex">{highlight}</span> : null}
        {showArtifact ? (
          <span className="mb-3 flex min-w-0 items-center gap-1.5 border-b pb-2 text-muted-foreground text-xs">
            <ArtifactIcon className="size-3.5 shrink-0" />
            <span className="truncate">
              <strong className="font-medium text-foreground">
                {thread.artifactId}
              </strong>{" "}
              · {thread.artifactTitle}
            </span>
          </span>
        ) : null}
        <span className="flex items-start gap-2.5">
          <span className="relative shrink-0">
            <Avatar className="size-8">
              <AvatarFallback className="text-xs">
                {avatarInitial(primaryMessage.initials)}
              </AvatarFallback>
            </Avatar>
            {thread.unread ? (
              <span
                aria-hidden="true"
                className="absolute -top-0.5 -right-0.5 size-2.5 rounded-full border-2 border-background bg-primary"
              />
            ) : null}
          </span>
          <span className="min-w-0 flex-1">
            <span className="flex items-start justify-between gap-2">
              <strong className="truncate text-sm">
                {primaryMessage.author}
              </strong>
              <span className="shrink-0 text-muted-foreground text-xs">
                {primaryMessage.time}
              </span>
            </span>
            <span className="mt-1 line-clamp-3 block text-sm leading-5">
              {primaryMessage.body}
            </span>
          </span>
        </span>
        {selected ? <ThreadReplies replies={thread.replies} /> : null}
        <span className="mt-3 flex flex-wrap items-center gap-1 border-t pt-2">
          {reasons ??
            thread.reasons.map((reason) => (
              <Badge
                key={reason}
                variant={reason === Reason.Mention ? "info" : "secondary"}
              >
                {reason}
              </Badge>
            ))}
          {thread.replies.length ? (
            <Badge variant="secondary">
              {thread.replies.length}{" "}
              {thread.replies.length === 1 ? "reply" : "replies"}
            </Badge>
          ) : null}
          <span className="min-w-0 flex-1 truncate text-right text-muted-foreground text-xs">
            {thread.anchorDetail}
          </span>
        </span>
      </button>
      <ThreadRowActions
        archived={archived || view === InboxView.Archive}
        bookmarked={bookmarked}
        onArchive={onArchive}
        onBookmark={onBookmark}
        onRead={onRead}
        onResolve={onResolve}
        raised={showArtifact && !highlight}
        thread={thread}
      />
      {selected ? (
        <ThreadComposer
          onReply={onReply}
          onResolve={onResolve}
          resolved={thread.resolved}
        />
      ) : null}
    </article>
  );
}

export function ThreadComposer({
  onReply,
  onResolve,
  resolved,
  textareaClassName,
}: {
  onReply: (body: string) => void;
  onResolve: () => void;
  resolved: boolean;
  textareaClassName?: string;
}) {
  const [reply, setReply] = useState("");
  if (resolved) {
    return (
      <div className="flex items-center justify-between gap-2 border-t p-3 text-muted-foreground text-sm">
        <span>Resolved · no longer blocks inbox zero.</span>
        <Button onClick={onResolve} size="sm" variant="outline">
          Reopen
        </Button>
      </div>
    );
  }
  return (
    <div className="border-t p-3">
      <Textarea
        className={cn("min-h-16 resize-none", textareaClassName)}
        onChange={(event) => setReply(event.target.value)}
        placeholder="Reply or add others with @"
        value={reply}
      />
      <div className="mt-2 flex items-center justify-between">
        <Button onClick={onResolve} size="sm" variant="ghost">
          <CheckIcon /> Resolve
        </Button>
        <Button
          disabled={!reply.trim()}
          onClick={() => {
            onReply(reply.trim());
            setReply("");
          }}
          size="sm"
        >
          Reply
        </Button>
      </div>
    </div>
  );
}

export function ThreadReplies({ replies }: { replies: Thread["replies"] }) {
  if (!replies.length) {
    return null;
  }
  return (
    <span className="mt-3 block space-y-2 border-t pt-3">
      {replies.map((message) => (
        <span
          className="flex items-start gap-2.5"
          key={`${message.author}-${message.time}-${message.body}`}
        >
          <Avatar className="size-7 shrink-0">
            <AvatarFallback className="text-[10px]">
              {avatarInitial(message.initials)}
            </AvatarFallback>
          </Avatar>
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-1.5 text-sm">
              <strong>{message.author}</strong>
              <span className="text-muted-foreground text-xs">
                {message.time}
              </span>
            </span>
            <span className="mt-0.5 line-clamp-2 block text-sm leading-5">
              {message.body}
            </span>
          </span>
        </span>
      ))}
    </span>
  );
}

export function ThreadRowActions({
  archived,
  bookmarked,
  onArchive,
  onBookmark,
  onRead,
  onResolve,
  raised,
  thread,
}: {
  archived: boolean;
  bookmarked: boolean;
  onArchive: () => void;
  onBookmark: () => void;
  onRead: () => void;
  onResolve: () => void;
  raised: boolean;
  thread: Thread;
}) {
  return (
    <div
      className={cn(
        "absolute right-2 hidden",
        raised ? "top-10" : "top-2",
        "items-center rounded-md border bg-background p-0.5 shadow-sm group-focus-within:flex group-hover:flex"
      )}
    >
      <RowAction
        label={thread.resolved ? "Reopen comment" : "Resolve comment"}
        onClick={onResolve}
      >
        <CheckIcon />
      </RowAction>
      <RowAction
        label={thread.unread ? "Mark read" : "Mark unread"}
        onClick={onRead}
      >
        {thread.unread ? <MailOpenIcon /> : <MailIcon />}
      </RowAction>
      <RowAction
        label={bookmarked ? "Remove bookmark" : "Bookmark"}
        onClick={onBookmark}
      >
        <BookmarkIcon className={bookmarked ? "fill-current" : undefined} />
      </RowAction>
      <RowAction
        label={archived ? "Restore notification" : "Archive notification"}
        onClick={onArchive}
      >
        {archived ? <RotateCcwIcon /> : <ArchiveIcon />}
      </RowAction>
    </div>
  );
}
