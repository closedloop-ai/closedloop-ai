import type {
  TraceCommentKind,
  TraceCommentMentions,
} from "@repo/api/src/types/comment";
import type { CommentAnchor } from "@repo/api/src/types/comment-anchor";
import type { CommentAnchorKind } from "@repo/api/src/types/comment-anchor-kind";
import type { CollectionCapabilities } from "@repo/api/src/types/comment-capabilities";
import type { MentionRange } from "@repo/api/src/types/comment-mention-range";
import type {
  CommentAttachmentDto,
  CommentDto,
  CommentReactionEmoji,
  CommentThreadDto,
} from "@repo/api/src/types/comment-thread-dto";
import type { ReactNode, RefObject } from "react";
import type { AttachmentPreviewUrl } from "../../comments/use-comment-attachment-previews";
import type { ArtifactDetailTab } from "../../lib/artifact-detail-tab";
import type { CommentsPaneRenderComposer } from "./comments-pane-composer";
import type {
  CommentsPaneAnchorStateLabels,
  CommentsPaneBranchScope,
  CommentsPaneComposerTarget,
  CommentsPaneDraft,
  CommentsPaneDrafts,
  CommentsPaneLayout,
  CommentsPaneLoadState,
} from "./comments-pane-model";
import type { CommentsPaneWriteError } from "./use-pending-submissions";

type WriteResult = Promise<void> | void;

export type CommentsPaneCallbacks = {
  onCreateThread?: (input: {
    anchor: CommentAnchor;
    attachments?: readonly File[];
    body: string;
    kind?: TraceCommentKind;
    mentions?: TraceCommentMentions;
    mentionRanges?: MentionRange[];
  }) => WriteResult;
  onReply?: (
    threadId: string,
    input: {
      attachments?: readonly File[];
      body: string;
      mentions?: TraceCommentMentions;
      mentionRanges?: MentionRange[];
    }
  ) => WriteResult;
  onEdit?: (
    commentId: string,
    input: {
      attachments?: readonly File[];
      body: string;
      expectedRevision: number;
      mentions?: TraceCommentMentions;
      mentionRanges?: MentionRange[];
      removedAttachmentIds?: readonly string[];
    }
  ) => WriteResult;
  onDelete?: (target: { commentId: string; threadId: string }) => WriteResult;
  onResolve?: (threadId: string) => WriteResult;
  onReopen?: (threadId: string) => WriteResult;
  onRetrySync?: (threadId: string) => WriteResult;
  onToggleReaction?: (input: {
    commentId: string;
    emoji: CommentReactionEmoji;
    reacted: boolean;
  }) => WriteResult;
  onOpenAttachment?: (attachment: CommentAttachmentDto) => WriteResult;
  attachmentPreviewUrl?: AttachmentPreviewUrl;
  onRetryLoad?: () => void;
  onSelectThread?: (threadId: string) => void;
  onRevealAnchor?: (thread: CommentThreadDto) => void;
  onDraftChange: (key: string, draft: CommentsPaneDraft | null) => void;
  onWriteError?: (failure: CommentsPaneWriteError) => void;
};

export type CommentsPaneContentProps = CommentsPaneCallbacks & {
  activeAnchor?: CommentAnchor | null;
  addressedReplyId?: string | null;
  anchorStateLabels: CommentsPaneAnchorStateLabels;
  branchScope?: CommentsPaneBranchScope;
  capabilities: CollectionCapabilities;
  commentHref?: (threadId: string, replyId?: string) => string;
  composerPlaceholder?: string;
  creationWithheld?: boolean;
  composerTarget?: CommentsPaneComposerTarget | null;
  drafts: CommentsPaneDrafts;
  focusKey?: string | null;
  formatTimestamp?: (iso: string) => string;
  identity?: string;
  loadState: CommentsPaneLoadState;
  loadFailureMessage?: string;
  notice?: string | null;
  onCancelTarget?: () => void;
  onClose?: () => void;
  pendingDraftKeys?: readonly string[];
  reactorName?: (userId: string) => string;
  renderBody?: (body: string, comment: CommentDto) => ReactNode;
  /** A host's provenance for one comment, shown above its body. */
  renderCommentProvenance?: (
    comment: CommentDto,
    thread: CommentThreadDto
  ) => ReactNode;
  renderComposer?: CommentsPaneRenderComposer;
  revealableAnchorKinds?: readonly CommentAnchorKind[];
  scrollRequest?: { threadId: string; sequence: number } | null;
  selectedThreadId?: string | null;
  threadCapabilities?: (thread: CommentThreadDto) => CollectionCapabilities;
  threads: readonly CommentThreadDto[];
  title?: string;
};

export type CommentsPaneProps = Omit<
  CommentsPaneContentProps,
  "addressedReplyId" | "commentHref"
> & {
  availableWidth?: number;
  commentLinkTab: ArtifactDetailTab | null;
  description?: string;
  layout?: CommentsPaneLayout;
  onOpenChange: (open: boolean) => void;
  onWidthChange: (width: number) => void;
  onWidthCommit?: (width: number) => void;
  open: boolean;
  returnFocusRef?: RefObject<HTMLElement | null>;
  width: number;
};
