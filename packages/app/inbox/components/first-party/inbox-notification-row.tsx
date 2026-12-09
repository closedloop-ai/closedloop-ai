"use client";

import { Badge } from "@repo/design-system/components/ui/badge";
import { Button } from "@repo/design-system/components/ui/button";
import { CHIP_FOCUS_RING_CLASS } from "@repo/design-system/components/ui/chip";
import { PersonAvatar } from "@repo/design-system/components/ui/person-avatar";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@repo/design-system/components/ui/tooltip";
import { cn } from "@repo/design-system/lib/utils";
import {
  ArchiveIcon,
  BookmarkIcon,
  CheckIcon,
  MailIcon,
  Trash2Icon,
} from "lucide-react";
import type { ReactNode } from "react";
import { formatRelativeTimeOrFallback } from "../../../shared/lib/date-utils";
import { useSwipeToDelete } from "../../hooks/use-swipe-to-delete";
import type { InboxCopy } from "../../lib/inbox-copy";
import type { InboxRowViewModel } from "../../lib/inbox-row-view-model";
import { InboxReasonBadge } from "../inbox-reason-badge";
import { INBOX_ARTIFACT_ICONS } from "./inbox-artifact-icons";
import { InboxCodeExcerpt } from "./inbox-code-excerpt";
import {
  type InboxRowExpansion,
  InboxThreadComments,
  InboxThreadComposer,
} from "./inbox-thread-expansion";

export type InboxNotificationRowProps = {
  row: InboxRowViewModel;
  copy: Pick<InboxCopy, "actions" | "replies" | "states" | "subscriptions">;
  selected: boolean;
  expansion?: InboxRowExpansion;
  onSelect: (row: InboxRowViewModel) => void;
  onCollapse?: (row: InboxRowViewModel) => void;
  onArchive: (row: InboxRowViewModel) => void;
  onMarkUnread: (row: InboxRowViewModel) => void;
  onResolve: (row: InboxRowViewModel) => void;
  onDelete?: (row: InboxRowViewModel) => void;
  onBookmark: (row: InboxRowViewModel) => void;
};

export function InboxNotificationRow({
  row,
  copy,
  selected,
  expansion,
  onSelect,
  onCollapse,
  onArchive,
  onMarkUnread,
  onResolve,
  onDelete,
  onBookmark,
}: InboxNotificationRowProps) {
  const title = row.artifactTitle ?? copy.states.noLongerAccessible;
  const artifactLine = title;
  const thread = expansion?.thread ?? null;
  return (
    <article
      className={cn(
        "group relative mx-2 my-3 overflow-hidden rounded-lg border transition-colors",
        rowToneClass(row, selected)
      )}
      data-notification-id={row.id}
      data-resolved={row.threadResolved ? "true" : "false"}
      data-unread={row.unread ? "true" : "false"}
    >
      <SwipeToDeleteFrame onDelete={onDelete ? () => onDelete(row) : undefined}>
        {thread && expansion ? (
          <>
            <button
              aria-expanded="true"
              aria-label={title}
              className={cn("block w-full text-left", CHIP_FOCUS_RING_CLASS)}
              data-testid="inbox-row-collapse"
              onClick={() => (onCollapse ?? onSelect)(row)}
              type="button"
            >
              <RowHeader copy={copy} row={row} title={artifactLine} />
            </button>
            <div className="border-t">
              <InboxCodeExcerpt thread={thread} />
              <InboxThreadComments
                copy={copy}
                newCommentIds={expansion.newCommentIds}
                onDeleteComment={expansion.onDeleteComment}
                onEditComment={expansion.onEditComment}
                thread={thread}
                usersById={expansion.usersById}
              />
            </div>
            <InboxThreadComposer
              copy={copy}
              expansion={expansion}
              key={thread.id}
              thread={thread}
            />
          </>
        ) : (
          <button
            aria-current={selected ? "true" : undefined}
            className={cn(
              "w-full text-left focus-visible:ring-inset",
              CHIP_FOCUS_RING_CLASS
            )}
            onClick={() => onSelect(row)}
            type="button"
          >
            {row.threadResolved ? (
              <ResolvedRowSummary copy={copy} row={row} title={artifactLine} />
            ) : (
              <RowHeader copy={copy} row={row} title={artifactLine} />
            )}
            {row.snippet && !row.threadResolved ? (
              <span className="mx-4 mb-3.5 flex items-start gap-2 border-t pt-3">
                <PersonAvatar
                  className="size-5"
                  decorative
                  fallbackClassName="text-[9px]"
                  name={row.actorName ?? ""}
                />
                <span className="line-clamp-2 min-w-0 flex-1 text-base leading-5">
                  <strong className="font-medium">{row.actorName}</strong>{" "}
                  {row.snippet}
                </span>
              </span>
            ) : null}
          </button>
        )}
        <RowActions
          copy={copy}
          onArchive={onArchive}
          onBookmark={onBookmark}
          onMarkUnread={onMarkUnread}
          onResolve={onResolve}
          row={row}
        />
      </SwipeToDeleteFrame>
    </article>
  );
}

function rowToneClass(row: InboxRowViewModel, selected: boolean) {
  if (selected) {
    return "border-blue-200 bg-blue-50 shadow-xs dark:border-blue-900 dark:bg-blue-950/40";
  }
  return waitsOnViewer(row)
    ? "border-border bg-card shadow-sm"
    : "border-transparent bg-surface-1";
}

function waitsOnViewer(row: InboxRowViewModel): boolean {
  return row.unread && !row.threadResolved;
}

function RowHeader({
  row,
  copy,
  title,
}: {
  row: InboxRowViewModel;
  copy: Pick<InboxCopy, "replies">;
  title: string | undefined;
}) {
  const ArtifactIcon = row.artifactType
    ? INBOX_ARTIFACT_ICONS[row.artifactType]
    : null;
  const weight = waitsOnViewer(row)
    ? "font-semibold text-foreground"
    : "text-muted-foreground";
  return (
    <span className="block px-4 py-3.5">
      {title ? (
        <span className="flex min-w-0 items-center gap-1.5 text-lg">
          {ArtifactIcon ? (
            <ArtifactIcon className="size-4 shrink-0 text-muted-foreground" />
          ) : null}
          {row.artifactSlug ? (
            <span className={cn("shrink-0", weight)}>{row.artifactSlug}</span>
          ) : null}
          <span className={cn("min-w-0 flex-1 truncate", weight)}>{title}</span>
          <RowTime row={row} />
        </span>
      ) : null}
      <span
        className={cn(
          "flex min-w-0 flex-wrap items-center gap-1.5",
          title && "mt-2.5"
        )}
      >
        <InboxReasonBadge label={row.reasonLabel} type={row.type} />
        {row.projectName ? (
          <Badge variant="outline">{row.projectName}</Badge>
        ) : null}
        {row.replyCount ? (
          <Badge variant="secondary">
            {row.replyCount}{" "}
            {row.replyCount === 1 ? copy.replies.one : copy.replies.other}
          </Badge>
        ) : null}
        {row.bookmarked ? (
          <BookmarkIcon
            aria-hidden="true"
            className="size-3.5 fill-current text-muted-foreground"
          />
        ) : null}
        {title ? null : (
          <span className="ml-auto flex items-center gap-1.5">
            <RowTime row={row} />
          </span>
        )}
      </span>
    </span>
  );
}

function ResolvedRowSummary({
  row,
  copy,
  title,
}: {
  row: InboxRowViewModel;
  copy: Pick<InboxCopy, "actions">;
  title: string | undefined;
}) {
  const ArtifactIcon = row.artifactType
    ? INBOX_ARTIFACT_ICONS[row.artifactType]
    : null;
  return (
    <span className="flex min-w-0 items-center gap-1.5 px-4 py-2.5 text-muted-foreground">
      {ArtifactIcon ? <ArtifactIcon className="size-4 shrink-0" /> : null}
      {row.artifactSlug ? (
        <span className="shrink-0 text-base">{row.artifactSlug}</span>
      ) : null}
      <span className="min-w-0 flex-1 truncate text-base">{title}</span>
      <Badge variant="outline">
        <CheckIcon aria-hidden="true" />
        {copy.actions.resolvedTag}
      </Badge>
      <RowTime row={row} />
    </span>
  );
}

function RowTime({ row }: { row: InboxRowViewModel }) {
  return (
    <>
      <time
        className="shrink-0 text-muted-foreground text-xs"
        dateTime={row.lastActivityAt}
      >
        {formatRelativeTimeOrFallback(row.lastActivityAt)}
      </time>
      {waitsOnViewer(row) ? (
        <>
          <span
            aria-hidden="true"
            className="size-2 shrink-0 rounded-full bg-primary"
          />
          <span className="sr-only">Unread</span>
        </>
      ) : null}
    </>
  );
}

function RowActions({
  row,
  copy,
  onArchive,
  onMarkUnread,
  onBookmark,
  onResolve,
}: Pick<
  InboxNotificationRowProps,
  "row" | "copy" | "onArchive" | "onMarkUnread" | "onBookmark" | "onResolve"
>) {
  return (
    <div className="absolute top-1/2 right-2 hidden -translate-y-1/2 items-center rounded-md border bg-background p-0.5 shadow-sm group-focus-within:flex group-hover:flex">
      <ActionButton label={copy.actions.resolve} onClick={() => onResolve(row)}>
        <CheckIcon />
      </ActionButton>
      <ActionButton
        disabled={row.unread}
        label={copy.actions.markUnread}
        onClick={() => onMarkUnread(row)}
      >
        <MarkUnreadIcon />
      </ActionButton>
      <ActionButton
        label={copy.actions.bookmark}
        onClick={() => onBookmark(row)}
        pressed={row.bookmarked}
      >
        <BookmarkIcon className={cn(row.bookmarked && "fill-current")} />
      </ActionButton>
      <ActionButton
        label={copy.actions.archive}
        onClick={() => onArchive(row)}
        pressed={row.archived}
      >
        <ArchiveIcon />
      </ActionButton>
    </div>
  );
}

function ActionButton({
  label,
  onClick,
  pressed,
  disabled,
  children,
}: {
  label: string;
  onClick: () => void;
  pressed?: boolean;
  disabled?: boolean;
  children: ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          aria-label={label}
          aria-pressed={pressed}
          disabled={disabled}
          onClick={onClick}
          size="icon-sm"
          variant="ghost"
        >
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

function SwipeToDeleteFrame({
  onDelete,
  children,
}: {
  onDelete: (() => void) | undefined;
  children: ReactNode;
}) {
  const swipe = useSwipeToDelete(onDelete ?? NO_DELETE);
  if (!onDelete) {
    return children;
  }
  return (
    <>
      <div
        aria-hidden="true"
        className={cn(
          "absolute inset-y-0 right-0 overflow-hidden bg-destructive",
          !swipe.dragging && "transition-[width] motion-reduce:transition-none"
        )}
        style={{ width: -swipe.offset }}
      >
        <div className="absolute inset-y-0 right-0 flex w-16 items-center justify-center text-white">
          <Trash2Icon />
        </div>
      </div>
      <div
        className={cn(
          "relative bg-inherit",
          !swipe.dragging &&
            "transition-transform motion-reduce:transition-none"
        )}
        data-testid="inbox-row-swipe-surface"
        style={{
          touchAction: "pan-y",
          transform: `translateX(${swipe.offset}px)`,
        }}
        {...swipe.handlers}
      >
        {children}
      </div>
    </>
  );
}

const NO_DELETE = () => undefined;

function MarkUnreadIcon() {
  return (
    <span className="relative inline-flex">
      <MailIcon />
      <span
        aria-hidden="true"
        className="absolute -top-0.5 -right-0.5 size-1.5 rounded-full bg-primary"
      />
    </span>
  );
}
