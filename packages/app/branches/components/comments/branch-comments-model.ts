import type {
  BranchCommentsState,
  BranchPrCommentKind,
} from "@repo/api/src/types/branch";
import {
  type BranchTraceCommentCollectionQuery,
  CommentSurface,
  CommentTargetType,
  ThreadSource,
  type TraceCommentTarget,
} from "@repo/api/src/types/comment";
import type {
  LabeledTraceAnchor,
  TraceCommentDraftTarget,
  TraceCommentRouting,
} from "@repo/app/shared/components/comments/sessions/comments-scope-model";
import {
  CommentsPaneOpenKey,
  CommentsPaneWidthKey,
} from "@repo/app/shared/components/comments/use-comments-pane-state";
import { ArtifactDetailTab } from "@repo/app/shared/lib/artifact-detail-tab";
import { formatRelativeTimeOrFallback } from "@repo/app/shared/lib/date-utils";

import type { ReactNode, RefObject } from "react";

export const BranchCommentsTab = {
  Details: "details",
  Sessions: "sessions",
} as const;

export type BranchCommentsTab =
  (typeof BranchCommentsTab)[keyof typeof BranchCommentsTab];

export const BranchCommentSource = {
  Platform: ThreadSource.Native,
  Provider: ThreadSource.Github,
} as const;

export type BranchCommentSource =
  (typeof BranchCommentSource)[keyof typeof BranchCommentSource];

export type BranchCommentAuthor = {
  avatarUrl?: string | null;
  id: string;
  name: string;
};

export type BranchCommentReply = {
  author: BranchCommentAuthor;
  body: string;
  canDelete: boolean;
  createdAtLabel: string;
  id: string;
  provider?: BranchProviderCommentProvenance | null;
};

export type BranchProviderCommentProvenance = {
  bodyTruncated: boolean;
  inReplyToId: string | null;
  kind: BranchPrCommentKind;
  line: number | null;
  login: string;
  path: string | null;
  providerUrl: string | null;
  resolved: boolean | null;
  stale: boolean;
  threadId: string | null;
};

export type BranchProviderCommentsAvailability = {
  bodyTruncatedCount: number;
  mixedProjection: boolean;
  omittedComments: number;
  providerTruncated: boolean;
  responseTruncated: boolean;
  stale: boolean;
  state: BranchCommentsState;
};

type BranchCommentThreadBase = {
  anchor?: LabeledTraceAnchor | null;
  author: BranchCommentAuthor;
  body: string;
  canDeleteThread: boolean;
  canEditRoot: boolean;
  canReply: boolean;
  createdAtLabel: string;
  id: string;
  provider?: BranchProviderCommentProvenance | null;
  pullRequestKey?: string | null;
  replies: readonly BranchCommentReply[];
  source: BranchCommentSource;

  canRetrySync?: boolean;

  syncAbandoned?: boolean;
  tab: BranchCommentsTab;
};

export type BranchCommentThread = BranchCommentThreadBase & TraceCommentRouting;

export type BranchCommentsWorkspaceProps = {
  activeTab: BranchCommentsTab;
  branchId: string;
  comments: readonly BranchCommentThread[];
  composerTarget?: TraceCommentDraftTarget | null;
  coverageNote?: string | null;
  hasError?: boolean;
  isLoading?: boolean;

  readFailed?: boolean;
  onClose: () => void;
  onCreate?: (input: {
    anchor: LabeledTraceAnchor;
    body: string;
    collectionQuery?: BranchTraceCommentCollectionQuery;
    tab: BranchCommentsTab;
    target: TraceCommentTarget;
  }) => Promise<void> | void;
  onDeleteReply?: (
    replyId: string,
    target: TraceCommentTarget,
    collectionQuery?: BranchTraceCommentCollectionQuery
  ) => Promise<void> | void;
  onDeleteThread?: (
    threadId: string,
    target: TraceCommentTarget,
    collectionQuery?: BranchTraceCommentCollectionQuery
  ) => Promise<void> | void;
  onEditRoot?: (
    threadId: string,
    target: TraceCommentTarget,
    collectionQuery: BranchTraceCommentCollectionQuery | undefined,
    body: string
  ) => Promise<void> | void;
  onJump?: (anchor: LabeledTraceAnchor, target: TraceCommentTarget) => void;
  onReply?: (
    threadId: string,
    target: TraceCommentTarget,
    collectionQuery: BranchTraceCommentCollectionQuery | undefined,
    body: string
  ) => Promise<void> | void;

  onRetrySync?: (
    threadId: string,
    target: TraceCommentTarget,
    collectionQuery?: BranchTraceCommentCollectionQuery
  ) => Promise<void> | void;
  onWidthChange: (width: number) => void;
  open: boolean;
  providerAvailability?: BranchProviderCommentsAvailability | null;
  railId?: string;
  renderBody?: (body: string, thread: BranchCommentThread) => ReactNode;
  renderedSessionIds: readonly string[];
  returnFocusRef: RefObject<HTMLElement | null>;
  selectedPullRequestKey?: string | null;
  width: number;
};

export function formatBranchCommentTime(value: string): string {
  return formatRelativeTimeOrFallback(value, { fallback: "Unknown time" });
}

export const BranchCommentsPanelState = {
  Error: "error",
  Loading: "loading",
  Ready: "ready",
} as const;

export type BranchCommentsPanelState =
  (typeof BranchCommentsPanelState)[keyof typeof BranchCommentsPanelState];

export function resolveBranchCommentsPanelState({
  hasError,
  hasVisibleComments,
  isLoading,
}: {
  hasError: boolean;
  hasVisibleComments: boolean;
  isLoading: boolean;
}): BranchCommentsPanelState {
  if (hasVisibleComments) {
    return BranchCommentsPanelState.Ready;
  }
  if (isLoading) {
    return BranchCommentsPanelState.Loading;
  }
  if (hasError) {
    return BranchCommentsPanelState.Error;
  }
  return BranchCommentsPanelState.Ready;
}

export function branchCommentsScopeForTab(
  tab: ArtifactDetailTab
): BranchCommentsTab | null {
  if (tab === ArtifactDetailTab.Artifact) {
    return BranchCommentsTab.Details;
  }
  return tab === ArtifactDetailTab.Sessions ? BranchCommentsTab.Sessions : null;
}

export const BRANCH_COMMENTS_PANE_KEYS = {
  [BranchCommentsTab.Details]: {
    open: CommentsPaneOpenKey.BranchArtifact,
    width: CommentsPaneWidthKey.BranchArtifact,
  },
  [BranchCommentsTab.Sessions]: {
    open: CommentsPaneOpenKey.BranchSessions,
    width: CommentsPaneWidthKey.BranchSessions,
  },
} as const satisfies Record<
  BranchCommentsTab,
  { open: CommentsPaneOpenKey; width: CommentsPaneWidthKey }
>;

export const BRANCH_COMMENTS_READ_FAILED = "Branch comments could not be read.";

export function branchTimelineCommentTarget(
  branchId: string
): TraceCommentRouting {
  return {
    collectionQuery: { surface: CommentSurface.BranchTimeline },
    target: { type: CommentTargetType.Branch, id: branchId },
  };
}
