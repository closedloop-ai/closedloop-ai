"use client";

import type {
  TraceCommentReplyDraft,
  TraceCommentUpdate,
} from "@repo/api/src/types/comment";
import { clamp } from "@repo/api/src/utils/math";
import { sortByCreatedAtThenId } from "@repo/app/shared/comments/comment-sort";
import type {
  TraceCommentItem,
  TraceTextAnchor,
} from "@repo/app/shared/components/session-trace/trace-comments";
import {
  type MentionUser,
  mentionRangesField,
  resolveMentionLabel,
  seedMentionsFromIds,
} from "@repo/app/shared/lib/mentions";
import type { SortDirection } from "@repo/app/shared/lib/table-utils";
import { SyncAbandonedNotice } from "@repo/app/shared/trace-comments/sync-abandoned-notice";
import { OrgMentionComposer } from "@repo/app/users/components/org-mention-composer";
import { useOrganizationUsers } from "@repo/app/users/hooks/use-users";
import {
  CommentThreadAnchorPreview,
  CommentThreadCard,
  CommentThreadHeader,
  CommentThreadMain,
} from "@repo/design-system/components/ui/comment-thread";
import { PersonAvatar } from "@repo/design-system/components/ui/person-avatar";
import { cn } from "@repo/design-system/lib/utils";
import {
  ArrowDownWideNarrowIcon,
  ArrowUpNarrowWideIcon,
  CornerUpLeftIcon,
  CrosshairIcon,
  PanelRightCloseIcon,
  PencilIcon,
  Trash2Icon,
} from "lucide-react";
import type { ComponentProps, MouseEvent as ReactMouseEvent } from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  MentionChips,
  type ResolvedMention,
} from "./trace-comment-mention-chips";

type MentionResolver = (userIds: readonly string[]) => ResolvedMention[];

type MentionComposerSubmission = Parameters<
  ComponentProps<typeof OrgMentionComposer>["onSubmit"]
>[0];

type CommentSortDir = SortDirection;

export function TraceCommentsRail({
  activeRow,
  comments,
  onCollapse,
  onDelete,
  onJump,
  onReply,
  onRetrySync,
  onUpdate,
  onWidthChange,
  selectedThreadId,
  traceIdentity,
  width,
}: Readonly<{
  activeRow?: number | null;
  comments: readonly TraceCommentItem[];
  onCollapse?: () => void;
  onDelete?: (commentId: string) => void;
  onJump: (row: number, flash?: boolean, anchor?: TraceTextAnchor) => void;
  onReply?: (commentId: string, draft: TraceCommentReplyDraft) => void;
  onRetrySync?: (commentId: string) => void;
  onUpdate?: (commentId: string, update: TraceCommentUpdate) => void;
  onWidthChange?: (width: number) => void;
  selectedThreadId?: string | null;
  traceIdentity?: string;
  width?: number;
}>) {
  const resizeCleanupRef = useRef<(() => void) | null>(null);
  const streamRef = useRef<HTMLDivElement>(null);
  const [sortDir, setSortDir] = useState<CommentSortDir>("desc");
  const [lastTraceIdentity, setLastTraceIdentity] = useState(traceIdentity);
  if (traceIdentity !== lastTraceIdentity) {
    setLastTraceIdentity(traceIdentity);
    setSortDir("desc");
  }
  const toggleSortDir = useCallback(
    () => setSortDir((prev) => (prev === "desc" ? "asc" : "desc")),
    []
  );
  const sortedComments = useMemo(
    () => sortByCreatedAtThenId(comments, sortDir),
    [comments, sortDir]
  );

  const revealedThreadIdRef = useRef<string | null>(null);
  const selectedIsRendered = sortedComments.some(
    (comment) => comment.threadId === selectedThreadId
  );
  useEffect(() => {
    if (!selectedThreadId) {
      revealedThreadIdRef.current = null;
      return;
    }
    if (
      !selectedIsRendered ||
      revealedThreadIdRef.current === selectedThreadId
    ) {
      return;
    }
    const card = findCommentCard(streamRef.current, selectedThreadId);
    if (!card) {
      return;
    }
    revealedThreadIdRef.current = selectedThreadId;
    card.scrollIntoView({ block: "nearest" });
  }, [selectedThreadId, selectedIsRendered]);
  const { data: users } = useOrganizationUsers();
  const usersById = useMemo(() => {
    const map = new Map<string, MentionUser>();
    for (const user of users ?? []) {
      map.set(user.id, {
        id: user.id,
        firstName: user.firstName,
        lastName: user.lastName,
        email: user.email,
        avatarUrl: user.avatarUrl,
        active: user.active,
      });
    }
    return map;
  }, [users]);
  const resolveMentions = useCallback<MentionResolver>(
    (userIds) =>
      userIds.map((id) => ({
        id,
        label: resolveMentionLabel(id, usersById),
      })),
    [usersById]
  );
  const startResize = useCallback(
    (event: ReactMouseEvent<HTMLDivElement>) => {
      if (!(onWidthChange && width != null)) {
        return;
      }
      event.preventDefault();
      const handle = event.currentTarget;
      const shell = handle.closest<HTMLElement>(".sd3");
      if (!shell) {
        return;
      }
      const resizeShell = shell;
      const rail = handle.closest<HTMLElement>(".sd3-cmts");
      const startX = event.clientX;
      const railWidth = rail?.getBoundingClientRect().width;
      const startWidth = railWidth && railWidth > 0 ? railWidth : width;

      function onMove(moveEvent: globalThis.MouseEvent) {
        const max = Math.max(320, resizeShell.clientWidth * 0.5);
        const nextWidth = clamp(
          startWidth - (moveEvent.clientX - startX),
          300,
          max
        );
        resizeShell.style.setProperty("--sd3-cmts-w", `${nextWidth}px`);
        onWidthChange?.(nextWidth);
      }

      function onUp() {
        globalThis.document.removeEventListener("mousemove", onMove);
        globalThis.document.removeEventListener("mouseup", onUp);
        handle.classList.remove("dragging");
        globalThis.document.body.style.cursor = "";
        globalThis.document.body.style.userSelect = "";
        resizeCleanupRef.current = null;
      }

      handle.classList.add("dragging");
      globalThis.document.body.style.cursor = "col-resize";
      globalThis.document.body.style.userSelect = "none";
      globalThis.document.addEventListener("mousemove", onMove);
      globalThis.document.addEventListener("mouseup", onUp);
      resizeCleanupRef.current = onUp;
    },
    [onWidthChange, width]
  );

  useEffect(() => () => resizeCleanupRef.current?.(), []);

  return (
    <aside className="sd3-cmts fp">
      {onWidthChange ? (
        // biome-ignore lint/a11y/noStaticElementInteractions: FEA-1770 source keeps the resize handle mouse-only and non-focusable.
        // biome-ignore lint/a11y/noNoninteractiveElementInteractions: FEA-1770 source keeps the resize handle mouse-only and non-focusable.
        <div
          className="fp-resize"
          onMouseDown={startResize}
          title="Drag to resize"
        />
      ) : null}
      <div className="fp-head">
        <div className="fp-head-row">
          <h2 className="fp-title">
            Comments <span className="fp-count">{comments.length}</span>
          </h2>
          <div className="fp-head-actions">
            <button
              aria-label={
                sortDir === "desc"
                  ? "Sort comments (newest first)"
                  : "Sort comments (oldest first)"
              }
              aria-pressed={sortDir === "asc"}
              className="fp-icon-btn fp-sort-btn"
              onClick={toggleSortDir}
              title={
                sortDir === "desc" ? "Sort: newest first" : "Sort: oldest first"
              }
              type="button"
            >
              {sortDir === "desc" ? (
                <ArrowDownWideNarrowIcon aria-hidden className="size-3.5" />
              ) : (
                <ArrowUpNarrowWideIcon aria-hidden className="size-3.5" />
              )}
            </button>
            {onCollapse ? (
              <button
                aria-label="Collapse comments panel"
                className="fp-icon-btn fp-collapse-btn"
                onClick={onCollapse}
                title="Collapse comments"
                type="button"
              >
                <PanelRightCloseIcon aria-hidden className="size-3.5" />
              </button>
            ) : null}
          </div>
        </div>
      </div>

      <div className="fp-stream" ref={streamRef}>
        {sortedComments.length === 0 ? (
          <div className="px-4 py-8 text-center">
            <p className="font-medium text-sm">{TRACE_COMMENTS_EMPTY_TITLE}</p>
            <p className="mt-1 text-muted-foreground text-xs">
              Select trace text to anchor the next comment.
            </p>
          </div>
        ) : (
          sortedComments.map((comment) => (
            <TraceCommentCard
              active={comment.anchor.row === activeRow}
              comment={comment}
              key={comment.id}
              mentionUsersById={usersById}
              onDelete={onDelete}
              onJump={onJump}
              onReply={onReply}
              onRetrySync={onRetrySync}
              onUpdate={onUpdate}
              resolveMentions={resolveMentions}
              selected={comment.threadId === selectedThreadId}
            />
          ))
        )}
      </div>

      <div className="fp-composer fp-composer-hint-only">
        <div className="fp-composer-hint">
          <CrosshairIcon aria-hidden className="size-3" />
          <span>Select trace text to open an inline comment composer</span>
        </div>
      </div>
    </aside>
  );
}

function retryHandlerFor(
  comment: TraceCommentItem,
  onRetrySync?: (commentId: string) => void
): ((commentId: string) => void) | undefined {
  return comment.canEdit ? onRetrySync : undefined;
}

function TraceCommentCard({
  active,
  comment,
  mentionUsersById,
  onDelete,
  onJump,
  onReply,
  onRetrySync,
  onUpdate,
  resolveMentions,
  selected,
}: Readonly<{
  active: boolean;
  comment: TraceCommentItem;
  mentionUsersById: ReadonlyMap<string, MentionUser>;
  onDelete?: (commentId: string) => void;
  onJump: (row: number, flash?: boolean, anchor?: TraceTextAnchor) => void;
  onReply?: (commentId: string, draft: TraceCommentReplyDraft) => void;
  onRetrySync?: (commentId: string) => void;
  onUpdate?: (commentId: string, update: TraceCommentUpdate) => void;
  resolveMentions: MentionResolver;
  selected: boolean;
}>) {
  const selectionChrome = commentCardSelectionChrome(active, selected);
  const [isEditing, setIsEditing] = useState(false);
  const [isReplying, setIsReplying] = useState(false);
  const jumpToComment = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (
      event.target instanceof Element &&
      event.target.closest("[data-comment-control]")
    ) {
      return;
    }
    onJump(comment.anchor.row, true, comment.anchor);
  };
  const canEdit = comment.canEdit && onUpdate;
  const canDelete = comment.canDelete && onDelete;
  const canReply = Boolean(onReply);
  const hasOwnedActions = Boolean(
    canEdit || canDelete || canReply || isEditing || isReplying
  );
  const editMentionSeed = seedMentionsFromIds(
    comment.mentions ?? [],
    mentionUsersById
  );
  const startEdit = (event: ReactMouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    setIsEditing(true);
  };
  const cancelEdit = () => setIsEditing(false);
  const saveEdit = ({
    mentionRanges,
    ...payload
  }: MentionComposerSubmission) => {
    onUpdate?.(comment.id, {
      ...payload,
      ...mentionRangesField(mentionRanges),
    });
    setIsEditing(false);
  };
  const deleteComment = (event: ReactMouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    onDelete?.(comment.id);
  };
  const startReply = (event: ReactMouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    setIsReplying(true);
  };
  const cancelReply = () => setIsReplying(false);
  const submitReply = ({
    mentionRanges,
    ...payload
  }: MentionComposerSubmission) => {
    onReply?.(comment.id, { ...payload, ...mentionRangesField(mentionRanges) });
    setIsReplying(false);
  };
  return (
    <CommentThreadCard
      aria-current={selectionChrome.ariaCurrent}
      className={cn(
        "fp-comment-card",
        selectionChrome.highlighted && "is-active"
      )}
      data-comment-thread-id={comment.threadId}
      interactive
      onClick={jumpToComment}
      selected={selectionChrome.highlighted}
    >
      <CommentThreadAnchorPreview className="cursor-pointer">
        {comment.anchor.selectedText}
      </CommentThreadAnchorPreview>
      <CommentThreadMain
        actions={
          <span
            className={cn(
              "fp-comment-actions",
              hasOwnedActions && "is-visible"
            )}
          >
            {isEditing ? null : (
              <>
                {canEdit ? (
                  <button
                    aria-label="Edit trace note"
                    className="fp-icon-btn"
                    onClick={startEdit}
                    title="Edit"
                    type="button"
                  >
                    <PencilIcon aria-hidden className="size-3" />
                  </button>
                ) : null}
                {canDelete ? (
                  <button
                    aria-label="Delete trace note"
                    className="fp-icon-btn"
                    onClick={deleteComment}
                    title="Delete"
                    type="button"
                  >
                    <Trash2Icon aria-hidden className="size-3" />
                  </button>
                ) : null}
              </>
            )}
            {canReply && !(isEditing || isReplying) ? (
              <button
                aria-label="Reply to trace note"
                className="fp-icon-btn"
                onClick={startReply}
                title="Reply"
                type="button"
              >
                <CornerUpLeftIcon aria-hidden className="size-3" />
              </button>
            ) : null}
          </span>
        }
        avatar={
          <PersonAvatar
            avatarUrl={comment.authorAvatarUrl}
            className="size-[26px]"
            decorative
            fallbackClassName="text-[10px]"
            name={commentAuthorName(comment.authorName)}
          />
        }
        className="fp-comment-main"
        content={
          <>
            <CommentThreadHeader
              author={
                <b className="text-xs">
                  {commentAuthorName(comment.authorName)}
                </b>
              }
              metadata={
                <>
                  <span className="fp-when">{comment.createdAtLabel}</span>
                  {comment.syncAbandoned === true ? (
                    <SyncAbandonedNotice
                      commentId={comment.id}
                      isAuthor={comment.canEdit}
                      onRetrySync={retryHandlerFor(comment, onRetrySync)}
                    />
                  ) : null}
                </>
              }
            />
            {isEditing ? (
              <div className="mt-2">
                <OrgMentionComposer
                  autoFocus
                  cancelLabel="Cancel"
                  defaultValue={comment.body}
                  initialMentionRanges={comment.mentionRanges}
                  initialMentions={editMentionSeed}
                  onCancel={cancelEdit}
                  onSubmit={saveEdit}
                  placeholder="Edit comment"
                  submitLabel="Save"
                />
              </div>
            ) : (
              <>
                <div className="fp-comment-text">{comment.body}</div>
                <MentionChips
                  mentions={resolveMentions(comment.mentions ?? [])}
                />
              </>
            )}
            {comment.replies.length > 0 ? (
              <div className="fp-replies">
                {comment.replies.map((reply) => (
                  <div className="fp-reply" key={reply.id}>
                    <CommentThreadHeader
                      author={
                        <b className="text-xs">
                          {commentAuthorName(reply.authorName)}
                        </b>
                      }
                      metadata={
                        <>
                          <span className="fp-when">
                            {reply.createdAtLabel}
                          </span>
                          {reply.canDelete && onDelete ? (
                            <span className="fp-comment-actions is-visible">
                              <button
                                aria-label="Delete trace reply"
                                className="fp-icon-btn"
                                onClick={(event) => {
                                  event.stopPropagation();
                                  onDelete(reply.id);
                                }}
                                title="Delete"
                                type="button"
                              >
                                <Trash2Icon aria-hidden className="size-3" />
                              </button>
                            </span>
                          ) : null}
                        </>
                      }
                    />
                    <div className="fp-reply-text">{reply.body}</div>
                    <MentionChips
                      mentions={resolveMentions(reply.mentions ?? [])}
                    />
                  </div>
                ))}
              </div>
            ) : null}
            {isReplying ? (
              <div className="fp-reply-composer">
                <OrgMentionComposer
                  autoFocus
                  cancelLabel="Cancel"
                  onCancel={cancelReply}
                  onSubmit={submitReply}
                  placeholder="Reply..."
                  submitLabel="Reply"
                />
              </div>
            ) : null}
          </>
        }
      />
    </CommentThreadCard>
  );
}

export const TRACE_COMMENTS_EMPTY_TITLE = "No trace comments yet";

function findCommentCard(
  stream: HTMLDivElement | null,
  threadId: string
): Element | null {
  if (!stream) {
    return null;
  }
  for (const card of stream.querySelectorAll("[data-comment-thread-id]")) {
    if (card.getAttribute("data-comment-thread-id") === threadId) {
      return card;
    }
  }
  return null;
}

function commentCardSelectionChrome(
  active: boolean,
  selected: boolean
): { ariaCurrent: "true" | undefined; highlighted: boolean } {
  return {
    ariaCurrent: selected ? "true" : undefined,
    highlighted: active || selected,
  };
}

const UNKNOWN_COMMENT_AUTHOR_LABEL = "Unknown user";

function commentAuthorName(authorName: string | null): string {
  return authorName ?? UNKNOWN_COMMENT_AUTHOR_LABEL;
}
