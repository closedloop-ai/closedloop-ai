import { normalizeRepoFullName } from "@repo/api/src/types/branch-repository";
import {
  ThreadSource,
  ThreadStatus,
  type TraceCommentMentions,
} from "@repo/api/src/types/comment";
import {
  type CommentAnchor,
  CommentAnchorState,
} from "@repo/api/src/types/comment-anchor";
import { CommentAnchorKind } from "@repo/api/src/types/comment-anchor-kind";
import type { CollectionCapabilities } from "@repo/api/src/types/comment-capabilities";
import type { MentionRange } from "@repo/api/src/types/comment-mention-range";
import {
  type CommentDto,
  CommentSyncStatus,
  type CommentThreadDto,
} from "@repo/api/src/types/comment-thread-dto";
import { clamp } from "@repo/api/src/utils/math";

export const CommentsPaneLoadStatus = {
  Loading: "loading",
  Ready: "ready",
  Partial: "partial",
  Error: "error",
} as const;
export type CommentsPaneLoadStatus =
  (typeof CommentsPaneLoadStatus)[keyof typeof CommentsPaneLoadStatus];

export type CommentsPaneLoadState =
  | { status: typeof CommentsPaneLoadStatus.Loading }
  | { status: typeof CommentsPaneLoadStatus.Ready }
  | { status: typeof CommentsPaneLoadStatus.Partial }
  | { status: typeof CommentsPaneLoadStatus.Error };

export type CommentsPaneDraft = {
  body: string;
  kind?: CollectionCapabilities["commentKinds"][number];
  baseRevision?: number;
  mentions?: TraceCommentMentions;
  mentionRanges?: MentionRange[];
};

export type CommentsPaneDrafts = Readonly<Record<string, CommentsPaneDraft>>;

export const NEW_THREAD_DRAFT_KEY = "new-thread";

export function replyDraftKey(threadId: string): string {
  return `reply:${threadId}`;
}

export function editDraftKey(commentId: string): string {
  return `edit:${commentId}`;
}

export function deleteActionKey(commentId: string): string {
  return `delete:${commentId}`;
}

export function resolveActionKey(threadId: string): string {
  return `resolve:${threadId}`;
}

export function reopenActionKey(threadId: string): string {
  return `reopen:${threadId}`;
}

export function retrySyncActionKey(threadId: string): string {
  return `retry:${threadId}`;
}

export type CommentsPaneComposerTarget = {
  anchor: CommentAnchor;
  label?: string;
};

export type CommentsPaneBranchScope = {
  coverageNote?: string | null;
  renderedSessionIds: readonly string[];
  selectedPullRequestKey: string | null;
  tab: "details" | "sessions";
};

export type CommentsPaneThreadAffordances = {
  linkOut: string | null;
  reopen: boolean;
  reply: boolean;
  resolve: boolean;
  retrySync: boolean;
};

export type CommentsPaneCommentAffordances = {
  delete: boolean;
  edit: boolean;
};

export function threadAffordances(
  capabilities: CollectionCapabilities,
  thread: CommentThreadDto
): CommentsPaneThreadAffordances {
  const open = thread.status === ThreadStatus.Open;
  const syncFailed =
    thread.sync?.state === CommentSyncStatus.Failed ||
    thread.sync?.state === CommentSyncStatus.Abandoned;
  return {
    linkOut:
      capabilities.linkOut && thread.provider.linkOut
        ? thread.provider.linkOut
        : null,
    reopen: !open && capabilities.reopen && thread.permissions.canReopen,
    reply: open && capabilities.reply,
    resolve: open && capabilities.resolve && thread.permissions.canResolve,
    retrySync:
      syncFailed &&
      capabilities.retrySync &&
      thread.permissions.canRetrySync &&
      thread.comments[0]?.permissions.canEdit === true,
  };
}

export function commentAffordances(
  capabilities: CollectionCapabilities,
  comment: CommentDto
): CommentsPaneCommentAffordances {
  return {
    delete: capabilities.delete && comment.permissions.canDelete,
    edit: capabilities.edit && comment.permissions.canEdit,
  };
}

export function canCreateThread(
  capabilities: CollectionCapabilities,
  target: CommentsPaneComposerTarget | null | undefined
): target is CommentsPaneComposerTarget {
  return Boolean(
    capabilities.createThread &&
      target &&
      capabilities.anchorKinds.includes(target.anchor.kind)
  );
}

export function isAnchorRevealable(
  thread: CommentThreadDto,
  revealableAnchorKinds: readonly CommentAnchorKind[]
): boolean {
  if (!thread.anchor || thread.anchor.kind === CommentAnchorKind.Artifact) {
    return false;
  }
  if (
    thread.anchorState === CommentAnchorState.Orphaned ||
    thread.anchorState === CommentAnchorState.Outdated
  ) {
    return false;
  }
  return revealableAnchorKinds.includes(thread.anchor.kind);
}

export function anchorPreviewText(anchor: CommentAnchor | null): string | null {
  if (!anchor) {
    return null;
  }
  switch (anchor.kind) {
    case CommentAnchorKind.Artifact:
      return null;
    case CommentAnchorKind.Trace:
      return anchor.selectedText;
    case CommentAnchorKind.Text:
      return anchor.quote.exact;
    case CommentAnchorKind.Code:
      return anchor.endLine === null
        ? anchor.path
        : `${anchor.path}:${anchor.endLine}`;
    case CommentAnchorKind.Prototype:
      return anchor.textContext ?? null;
    default:
      return assertNever(anchor);
  }
}

export function isSameAnchor(
  left: CommentAnchor | null | undefined,
  right: CommentAnchor | null | undefined
): boolean {
  if (!(left && right)) {
    return false;
  }
  switch (left.kind) {
    case CommentAnchorKind.Artifact:
      return right.kind === CommentAnchorKind.Artifact;
    case CommentAnchorKind.Trace:
      return (
        right.kind === CommentAnchorKind.Trace &&
        left.traceId === right.traceId &&
        left.turnId === right.turnId &&
        left.row === right.row &&
        left.startOffset === right.startOffset &&
        left.endOffset === right.endOffset
      );
    case CommentAnchorKind.Text:
      return (
        right.kind === CommentAnchorKind.Text &&
        left.documentVersion === right.documentVersion &&
        left.quote.exact === right.quote.exact &&
        left.quote.prefix === right.quote.prefix &&
        left.quote.suffix === right.quote.suffix
      );
    case CommentAnchorKind.Code:
      return (
        right.kind === CommentAnchorKind.Code &&
        left.repository === right.repository &&
        left.commitSha === right.commitSha &&
        left.path === right.path &&
        left.side === right.side &&
        left.startLine === right.startLine &&
        left.endLine === right.endLine
      );
    case CommentAnchorKind.Prototype:
      return (
        right.kind === CommentAnchorKind.Prototype &&
        left.prototypeVersionId === right.prototypeVersionId &&
        left.route === right.route &&
        left.anchorId === right.anchorId
      );
    default:
      return assertNever(left);
  }
}

function assertNever(value: never): never {
  throw new Error(`Unhandled comment anchor: ${JSON.stringify(value)}`);
}

export type CommentsPaneAnchorStateLabels = Record<
  Exclude<CommentAnchorState, typeof CommentAnchorState.Anchored>,
  string | null
>;

export const NO_ANCHOR_STATE_LABELS: CommentsPaneAnchorStateLabels = {
  [CommentAnchorState.Moved]: null,
  [CommentAnchorState.Outdated]: null,
  [CommentAnchorState.Orphaned]: null,
};

export type CommentsPaneFilter = "all" | "open" | CommentAnchorKind;

export function commentsPaneFilters(
  capabilities: CollectionCapabilities
): CommentsPaneFilter[] {
  const filters: CommentsPaneFilter[] = ["all", "open"];
  return capabilities.anchorKinds.length > 1
    ? [...filters, ...capabilities.anchorKinds]
    : filters;
}

export function threadMatchesFilter(
  thread: CommentThreadDto,
  filter: CommentsPaneFilter
): boolean {
  if (filter === "all") {
    return true;
  }
  if (filter === "open") {
    return thread.status === ThreadStatus.Open;
  }
  return (thread.anchor?.kind ?? CommentAnchorKind.Artifact) === filter;
}

export function commentsPaneFilterLabel(
  filter: CommentsPaneFilter,
  compact = false
): string {
  if (filter === "all") {
    return compact ? "All" : "All comments";
  }
  if (filter === "open") {
    return compact ? "Open" : "Open comments";
  }
  const label =
    filter === CommentAnchorKind.Text
      ? "Content"
      : filter[0].toUpperCase() + filter.slice(1);
  return compact ? label : `${label} comments`;
}

export function threadInBranchScope(
  thread: CommentThreadDto,
  scope: CommentsPaneBranchScope | undefined
): boolean {
  if (!scope) {
    return true;
  }
  if (thread.source === ThreadSource.Github) {
    return (
      scope.tab === "details" &&
      scope.selectedPullRequestKey !== null &&
      providerThreadOnSelectedPullRequest(
        thread.provider,
        scope.selectedPullRequestKey
      )
    );
  }
  const sessionId =
    thread.anchor?.kind === CommentAnchorKind.Trace
      ? thread.anchor.sessionId
      : null;
  if (scope.tab === "sessions" && sessionId) {
    return scope.renderedSessionIds.includes(sessionId);
  }
  return true;
}

export const COMMENTS_COUNT_UNAVAILABLE_LABEL = "Unavailable";

export function commentsPaneCountLabel(
  loadState: CommentsPaneLoadState,
  count: number
): string | number | null {
  switch (loadState.status) {
    case CommentsPaneLoadStatus.Loading:
      return null;
    case CommentsPaneLoadStatus.Error:
      return COMMENTS_COUNT_UNAVAILABLE_LABEL;
    case CommentsPaneLoadStatus.Partial:
      return `${count} shown`;
    default:
      return count;
  }
}

export function commentsScopeAnnouncement(
  scope: CommentsPaneBranchScope
): string {
  if (scope.tab === "details") {
    return scope.selectedPullRequestKey
      ? `Comments updated for Branch details and pull request ${scope.selectedPullRequestKey}.`
      : "Comments updated for Branch details. No pull request is selected.";
  }
  return `Comments updated for Sessions and timeline. ${scope.renderedSessionIds.length} rendered Sessions included.`;
}

export const COMMENTS_NARROW_MAX_WIDTH = 1024;
export const COMMENTS_MOBILE_MAX_WIDTH = 639;
export const COMMENTS_RAIL_MIN_WIDTH = 280;
export const COMMENTS_RAIL_MAX_WIDTH = 560;
export const COMMENTS_RAIL_KEYBOARD_STEP = 16;

export const CommentsPaneLayout = {
  Wide: "wide",
  Narrow: "narrow",
  Mobile: "mobile",
} as const;
export type CommentsPaneLayout =
  (typeof CommentsPaneLayout)[keyof typeof CommentsPaneLayout];

export function commentsRailWidthBounds(availableWidth?: number): {
  max: number;
  min: number;
} {
  const available = availableWidth ?? Number.POSITIVE_INFINITY;
  return {
    max: Math.min(COMMENTS_RAIL_MAX_WIDTH, available),
    min: Math.min(COMMENTS_RAIL_MIN_WIDTH, available),
  };
}

export function clampCommentsRailWidth(
  width: number,
  availableWidth?: number
): number {
  const { max, min } = commentsRailWidthBounds(availableWidth);
  return clamp(width, min, max);
}

export const COMMENTS_NARROW_QUERY = `(max-width: ${COMMENTS_NARROW_MAX_WIDTH}px)`;

export type PullRequestKeySelection = {
  number: number;
  repository: string;
};

export function parsePullRequestKey(
  pullRequestKey: string | null | undefined
): PullRequestKeySelection | null {
  if (!pullRequestKey) {
    return null;
  }
  const separator = pullRequestKey.lastIndexOf("#");
  if (separator <= 0) {
    return null;
  }
  const repository = pullRequestKey.slice(0, separator);
  const number = Number(pullRequestKey.slice(separator + 1));
  return Number.isInteger(number) && number > 0 ? { number, repository } : null;
}

function providerThreadOnSelectedPullRequest(
  provider: CommentThreadDto["provider"],
  selectedPullRequestKey: string
): boolean {
  const { pullRequestNumber, repositoryFullName } = provider;
  if (pullRequestNumber === undefined && repositoryFullName === undefined) {
    return true;
  }
  const selected = parsePullRequestKey(selectedPullRequestKey);
  if (!selected) {
    return false;
  }
  return (
    (pullRequestNumber === undefined ||
      pullRequestNumber === selected.number) &&
    (repositoryFullName === undefined ||
      normalizeRepoFullName(repositoryFullName) ===
        normalizeRepoFullName(selected.repository))
  );
}

export const COMMENTS_PANE_TITLE = "Comments";

export const COMMENTS_PANE_LOAD_FAILED =
  "Comments are unavailable in this view.";

export const TRACE_COMMENT_SELECTION_GUIDANCE =
  "Select an eligible trace row or range to add a comment.";

export function reactionActionKey(commentId: string, emoji: string): string {
  return `react:${commentId}:${emoji}`;
}

export function attachActionKey(commentId: string, batch: number): string {
  return `attach:${commentId}:${batch}`;
}

export function removeAttachmentActionKey(attachmentId: string): string {
  return `remove-attachment:${attachmentId}`;
}

export function openAttachmentActionKey(attachmentId: string): string {
  return `open-attachment:${attachmentId}`;
}
