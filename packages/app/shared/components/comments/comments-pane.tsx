"use client";

import type { CollectionCapabilities } from "@repo/api/src/types/comment-capabilities";
import { formatDateTime } from "@repo/app/shared/lib/date-utils";
import { Button } from "@repo/design-system/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@repo/design-system/components/ui/dropdown-menu";
import { Skeleton } from "@repo/design-system/components/ui/skeleton";
import { MessageSquareIcon, XIcon } from "lucide-react";
import {
  useEffect,
  useEffectEvent,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import type { ArtifactDetailTab } from "../../lib/artifact-detail-tab";
import { CommentsLoadingRows } from "../artifact-detail-shell/artifact-detail-loading-body";
import { DetailLoadingSkeleton } from "../detail-state-shell";
import type {
  CommentsPaneContentProps,
  CommentsPaneProps,
} from "./comments-pane-contract";
import {
  COMMENTS_PANE_LOAD_FAILED,
  COMMENTS_PANE_TITLE,
  type CommentsPaneFilter,
  CommentsPaneLoadStatus,
  commentsPaneCountLabel,
  commentsPaneFilterLabel,
  commentsPaneFilters,
  commentsScopeAnnouncement,
  isAnchorRevealable,
  isSameAnchor,
  threadInBranchScope,
  threadMatchesFilter,
} from "./comments-pane-model";
import { NewThreadComposer } from "./comments-pane-new-thread-composer";
import { CommentsPaneThreadCard } from "./comments-pane-thread-card";
import { CommentsRailShell } from "./comments-rail-shell";
import { useCommentLinkProps } from "./use-comment-link-props";
import { usePendingSubmissions } from "./use-pending-submissions";

export function CommentsPane({
  availableWidth,
  commentLinkTab,
  description,
  layout,
  onOpenChange,
  onWidthChange,
  onWidthCommit,
  open,
  returnFocusRef,
  width,
  ...content
}: Readonly<CommentsPaneProps>) {
  const title = content.title ?? COMMENTS_PANE_TITLE;
  const close = () => {
    onOpenChange(false);
    returnFocusRef?.current?.focus();
  };
  return (
    <CommentsRailShell
      availableWidth={availableWidth}
      description={description ?? title}
      dismissOnEscape
      hideSheetClose
      keepOpenOnFieldEscape
      label={title}
      layout={layout}
      onClose={() => onOpenChange(false)}
      onWidthChange={onWidthChange}
      onWidthCommit={onWidthCommit}
      open={open}
      returnFocusRef={returnFocusRef}
      width={width}
    >
      {commentLinkTab ? (
        <LinkedCommentsPaneContent
          {...content}
          onClose={close}
          railTab={commentLinkTab}
        />
      ) : (
        <CommentsPaneContent {...content} onClose={close} />
      )}
    </CommentsRailShell>
  );
}

export function CommentsPaneContent(props: Readonly<CommentsPaneContentProps>) {
  const {
    activeAnchor,
    addressedReplyId,
    anchorStateLabels,
    branchScope,
    capabilities,
    drafts,
    formatTimestamp = formatDateTime,
    loadState,
    notice,
    onClose,
    reactorName,
    renderBody,
    revealableAnchorKinds = [],
    scrollRequest,
    selectedThreadId,
    threads,
    title = COMMENTS_PANE_TITLE,
  } = props;
  const headingId = useId();
  const [chosenFilter, setFilter] = useState<CommentsPaneFilter>("all");
  const filter = commentsPaneFilters(capabilities).includes(chosenFilter)
    ? chosenFilter
    : "all";
  const { isPending, submit } = usePendingSubmissions({
    externalPending: props.pendingDraftKeys,
    identity: props.identity,
    onDraftChange: props.onDraftChange,
    onWriteError: props.onWriteError,
  });
  const threadRefs = useRef(new Map<string, HTMLElement>());
  const addressedReplyRef = useRef<HTMLDivElement>(null);
  const scopedThreads = useMemo(
    () => threads.filter((thread) => threadInBranchScope(thread, branchScope)),
    [branchScope, threads]
  );
  const visibleThreads = scopedThreads.filter((thread) =>
    threadMatchesFilter(thread, filter)
  );
  const countLabel = commentsPaneCountLabel(loadState, scopedThreads.length);
  const loading = loadState.status === CommentsPaneLoadStatus.Loading;
  const failed = loadState.status === CommentsPaneLoadStatus.Error;
  const partialAndEmpty =
    loadState.status === CommentsPaneLoadStatus.Partial &&
    scopedThreads.length === 0;
  const coverageNote = notice ?? branchScope?.coverageNote ?? null;
  const showEmpty =
    !(loading || failed || partialAndEmpty) && visibleThreads.length === 0;

  const addressedReplyMounted = visibleThreads.some(
    (thread) =>
      thread.id === selectedThreadId &&
      thread.comments.some((comment) => comment.id === addressedReplyId)
  );
  const addressedReply = addressedReplyMounted ? addressedReplyId : null;
  useEffect(() => {
    if (!selectedThreadId) {
      return;
    }
    const target =
      (addressedReply ? addressedReplyRef.current : null) ??
      threadRefs.current.get(selectedThreadId);
    target?.scrollIntoView(COMMENT_SCROLL_OPTIONS);
  }, [selectedThreadId, addressedReply]);
  const stillSelected = useEffectEvent(
    (threadId: string) => threadId === selectedThreadId
  );
  useEffect(() => {
    if (scrollRequest && stillSelected(scrollRequest.threadId)) {
      threadRefs.current
        .get(scrollRequest.threadId)
        ?.scrollIntoView(COMMENT_SCROLL_OPTIONS);
    }
  }, [scrollRequest]);

  return (
    <section
      aria-busy={loading}
      aria-labelledby={headingId}
      className="flex min-h-0 flex-1 flex-col"
    >
      <div className="flex h-12 shrink-0 items-center gap-2 border-b px-4">
        <MessageSquareIcon
          aria-hidden
          className="size-4 text-muted-foreground"
        />
        <h2 className="font-medium text-sm" id={headingId}>
          {title}{" "}
          <span className="font-normal text-muted-foreground">
            {countLabel}
          </span>
        </h2>
        {loading ? (
          <Skeleton aria-hidden className="h-3.5 w-4 rounded-sm" />
        ) : null}
        <FilterMenu
          capabilities={capabilities}
          disabled={loading || failed}
          filter={filter}
          onFilterChange={setFilter}
        />
        {onClose ? (
          <Button
            aria-label="Close comments"
            onClick={onClose}
            size="icon-sm"
            type="button"
            variant="ghost"
          >
            <XIcon aria-hidden />
          </Button>
        ) : null}
      </div>
      {branchScope ? (
        <p aria-live="polite" className="sr-only">
          {commentsScopeAnnouncement(branchScope)}
        </p>
      ) : null}
      {coverageNote ? (
        <p
          className="border-b bg-muted/30 px-4 py-2 text-muted-foreground text-xs"
          role="status"
        >
          {coverageNote}
        </p>
      ) : null}
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-3">
        {failed ? (
          <LoadFailure
            message={props.loadFailureMessage}
            onRetryLoad={props.onRetryLoad}
          />
        ) : null}
        {loading ? (
          <DetailLoadingSkeleton
            className="flex flex-col gap-4"
            label={COMMENTS_LOADING_LABEL}
          >
            <CommentsLoadingRows />
          </DetailLoadingSkeleton>
        ) : null}
        {showEmpty ? <EmptyComments /> : null}
        {loading
          ? null
          : visibleThreads.map((thread) => (
              <CommentsPaneThreadCard
                addressedReplyId={
                  thread.id === selectedThreadId ? addressedReply : null
                }
                addressedReplyRef={
                  thread.id === selectedThreadId ? addressedReplyRef : undefined
                }
                anchorActive={isSameAnchor(thread.anchor, activeAnchor)}
                anchorStateLabels={anchorStateLabels}
                callbacks={props}
                capabilities={
                  props.threadCapabilities?.(thread) ?? capabilities
                }
                commentHref={props.commentHref}
                drafts={drafts}
                elementRef={(element) => {
                  if (element) {
                    threadRefs.current.set(thread.id, element);
                  } else {
                    threadRefs.current.delete(thread.id);
                  }
                }}
                formatTimestamp={formatTimestamp}
                isPending={isPending}
                key={thread.id}
                reactorName={reactorName}
                renderBody={renderBody}
                renderCommentProvenance={props.renderCommentProvenance}
                renderComposer={props.renderComposer}
                revealable={isAnchorRevealable(thread, revealableAnchorKinds)}
                selected={thread.id === selectedThreadId}
                submit={submit}
                thread={thread}
              />
            ))}
      </div>
      <NewThreadComposer
        {...props}
        disabled={loading || failed}
        isPending={isPending}
        submit={submit}
      />
    </section>
  );
}

function FilterMenu({
  capabilities,
  disabled,
  filter,
  onFilterChange,
}: Readonly<{
  capabilities: CollectionCapabilities;
  disabled: boolean;
  filter: CommentsPaneFilter;
  onFilterChange: (filter: CommentsPaneFilter) => void;
}>) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          className="ml-auto"
          disabled={disabled}
          size="sm"
          type="button"
          variant="ghost"
        >
          {commentsPaneFilterLabel(filter, true)}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {commentsPaneFilters(capabilities).map((value) => (
          <DropdownMenuItem key={value} onSelect={() => onFilterChange(value)}>
            {commentsPaneFilterLabel(value)}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function LoadFailure({
  message = COMMENTS_PANE_LOAD_FAILED,
  onRetryLoad,
}: Readonly<{ message?: string; onRetryLoad?: () => void }>) {
  return (
    <div
      className="flex items-center justify-between gap-2 rounded-md border border-destructive/25 bg-destructive/5 p-3"
      role="alert"
    >
      <p className="text-destructive text-sm">{message}</p>
      {onRetryLoad ? (
        <Button onClick={onRetryLoad} size="sm" type="button" variant="outline">
          Retry
        </Button>
      ) : null}
    </div>
  );
}

function EmptyComments() {
  return (
    <div className="flex items-start gap-2 rounded-md border bg-muted/25 p-3">
      <MessageSquareIcon
        aria-hidden
        className="mt-0.5 size-4 shrink-0 text-muted-foreground"
      />
      <p className="font-medium text-sm">No comments in this view</p>
    </div>
  );
}

const COMMENT_SCROLL_OPTIONS: ScrollIntoViewOptions = {
  behavior: "smooth",
  block: "center",
};

export const COMMENTS_LOADING_LABEL = "Loading comments…";

function LinkedCommentsPaneContent({
  railTab,
  ...content
}: Readonly<
  Omit<CommentsPaneContentProps, "addressedReplyId" | "commentHref"> & {
    railTab: ArtifactDetailTab;
  }
>) {
  const commentLink = useCommentLinkProps(railTab);
  return <CommentsPaneContent {...content} {...commentLink} />;
}
