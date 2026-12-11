"use client";

import type { BranchSelectedPullRequestIdentity } from "@repo/api/src/types/branch-associated-pull-request";
import {
  CommentSurface,
  ThreadSource,
  TraceCommentKind,
  type TraceTextAnchor,
} from "@repo/api/src/types/comment";
import {
  CapabilityGrant,
  COMMENT_SOURCE_POLICIES,
  type CollectionCapabilities,
  CommentPolicyKey,
} from "@repo/api/src/types/comment-capabilities";
import type { CommentsDataSource } from "@repo/app/shared/comments/comments-data-source";
import {
  type ArtifactComments,
  useArtifactComments,
  useHttpCommentsDataSource,
} from "@repo/app/shared/comments/use-artifact-comments";
import { CommentsPane } from "@repo/app/shared/components/comments/comments-pane";
import {
  type CommentsPaneBranchScope,
  CommentsPaneLoadStatus,
  NO_ANCHOR_STATE_LABELS,
} from "@repo/app/shared/components/comments/comments-pane-model";
import {
  type MergedComments,
  mergePendingDraftKeys,
  mergeSessionsComments,
} from "@repo/app/shared/components/comments/sessions/comments-scope-merge";
import type {
  RenderedSessions,
  TraceCommentDraftTarget,
} from "@repo/app/shared/components/comments/sessions/comments-scope-model";
import {
  type SessionComments,
  SessionCommentsSources,
  useSessionCommentsReports,
} from "@repo/app/shared/components/comments/sessions/rendered-session-comments-sources";
import { useAddressedCommentThread } from "@repo/app/shared/components/comments/sessions/use-addressed-comment-thread";
import { useSessionsCommentsPane } from "@repo/app/shared/components/comments/sessions/use-sessions-comments-pane";
import { useCommentsPaneDrafts } from "@repo/app/shared/components/comments/use-comments-pane-drafts";
import {
  DEFAULT_COMMENTS_WIDTH,
  useCommentsPaneVisibility,
  useCommentsPaneWidth,
  useEndCommentsPaneTransient,
} from "@repo/app/shared/components/comments/use-comments-pane-state";
import type { ArtifactDetailTab } from "@repo/app/shared/lib/artifact-detail-tab";
import { renderOrgMentionPaneComposer } from "@repo/app/users/components/org-mention-composer";
import { useCurrentUser } from "@repo/app/users/hooks/use-users";
import type { RefObject } from "react";
import { useState } from "react";
import { PrCommentMarkdown } from "../pr-comment-markdown";
import {
  BRANCH_COMMENTS_PANE_KEYS,
  BRANCH_COMMENTS_READ_FAILED,
  branchCommentsScopeForTab,
} from "./branch-comments-model";
import { BranchGitHubCommentProvenance } from "./branch-github-comment-provenance";

type BranchCommentsScope = CommentsPaneBranchScope["tab"];

export type BranchCommentsPaneProps = {
  branchArtifactId: string | null;
  activeTab: ArtifactDetailTab;
  selectedPullRequestKey: string | null;
  renderedSessions: RenderedSessions;
  composerTarget: TraceCommentDraftTarget | null;
  returnFocusRef?: RefObject<HTMLElement | null>;
  selectTabThenReveal: (
    tab: typeof ArtifactDetailTab.Sessions,
    reveal: () => void
  ) => void;
  onRevealTraceAnchor: (anchor: TraceTextAnchor) => void;
  addressedThreadId?: string | null;
  onSelectPullRequest?: (selection: BranchSelectedPullRequestIdentity) => void;
};

export function BranchCommentsPane(props: BranchCommentsPaneProps) {
  const dataSource = useHttpCommentsDataSource();
  const organizationId = useCurrentUser().data?.organizationId;
  return (
    <BranchCommentsPaneContent
      {...props}
      dataSource={dataSource}
      organizationId={organizationId}
    />
  );
}

export function BranchCommentsPaneContent({
  activeTab,
  branchArtifactId,
  composerTarget,
  dataSource,
  onRevealTraceAnchor,
  onSelectPullRequest,
  organizationId,
  renderedSessions,
  returnFocusRef,
  addressedThreadId,
  selectTabThenReveal,
  selectedPullRequestKey,
}: BranchCommentsPaneProps & {
  dataSource: CommentsDataSource;
  organizationId: string | null | undefined;
}) {
  const visibleScope = branchCommentsScopeForTab(activeTab);
  const [scope, setScope] = useState<BranchCommentsScope>(
    visibleScope ?? "details"
  );
  if (visibleScope && visibleScope !== scope) {
    setScope(visibleScope);
  }
  const keys = BRANCH_COMMENTS_PANE_KEYS[scope];
  const { hideTransiently, open, setOpen, showTransiently } =
    useCommentsPaneVisibility(keys.open);
  useEndCommentsPaneTransient(keys.open, branchArtifactId);
  const { commitWidth, setLiveWidth, width } = useCommentsPaneWidth(
    keys.width,
    DEFAULT_COMMENTS_WIDTH
  );
  const branch = useArtifactComments(
    {
      id: branchArtifactId ?? "",
      ...(scope === "sessions"
        ? { surface: CommentSurface.BranchTimeline }
        : {}),
    },
    { dataSource, organizationId, enabled: branchArtifactId !== null && open }
  );
  const [sessionReports, reportSession] = useSessionCommentsReports();
  const sessionIds =
    open && scope === "sessions" ? renderedSessions.sessionIds : NO_SESSION_IDS;
  const detailsDrafts = useCommentsPaneDrafts(`${branchArtifactId}:details`);
  const sessionsDrafts = useCommentsPaneDrafts(`${branchArtifactId}:sessions`);
  const { drafts, onDraftChange } =
    scope === "sessions" ? sessionsDrafts : detailsDrafts;
  const { pane, retryLoad, selectThread, sessions } = useSessionsCommentsPane({
    composerTarget: scope === "sessions" ? composerTarget : null,
    hideTransiently,
    onRevealTraceAnchor,
    selectTabThenReveal,
    sessionIds,
    sessionReports,
    timeline: branch,
  });
  const merged = mergeBranchComments({
    branch,
    hasArtifact: branchArtifactId !== null,
    scope,
    sessionCount: sessionIds.length,
    sessions,
  });
  const branchScope: CommentsPaneBranchScope = {
    coverageNote: scope === "sessions" ? renderedSessions.coverageNote : null,
    renderedSessionIds: sessionIds,
    selectedPullRequestKey,
    tab: scope,
  };
  useAddressedCommentThread({
    addressedThreadId,
    branchScope,
    loading: merged.status === CommentsPaneLoadStatus.Loading,
    onReveal: showTransiently,
    onSelect: selectThread,
    onSelectPullRequest,
    open,
    scoped: visibleScope !== null,
    threads: merged.threads,
  });
  const readFailed = branchArtifactId === null || branch.readFailed;
  const githubThreadIds = new Set(
    merged.threads.flatMap((thread) =>
      thread.source === ThreadSource.Github ? [thread.id] : []
    )
  );

  return (
    <>
      <SessionCommentsSources
        dataSource={dataSource}
        onReport={reportSession}
        organizationId={organizationId}
        reports={sessionReports}
        sessionIds={sessionIds}
      />
      {visibleScope ? (
        <CommentsPane
          anchorStateLabels={NO_ANCHOR_STATE_LABELS}
          branchScope={branchScope}
          commentLinkTab={activeTab}
          drafts={drafts}
          identity={`${branchArtifactId}:${scope}`}
          loadState={{
            status: readFailed ? CommentsPaneLoadStatus.Error : merged.status,
          }}
          onDraftChange={onDraftChange}
          onOpenChange={setOpen}
          {...pane}
          {...(branchArtifactId === null ? {} : { onRetryLoad: retryLoad })}
          creationWithheld={readFailed}
          {...(readFailed
            ? { loadFailureMessage: BRANCH_COMMENTS_READ_FAILED }
            : {})}
          onWidthChange={setLiveWidth}
          onWidthCommit={commitWidth}
          open={open}
          pendingDraftKeys={merged.pendingDraftKeys}
          renderBody={(body, comment) =>
            githubThreadIds.has(comment.threadId) ? (
              <PrCommentMarkdown className="text-sm" text={body} />
            ) : (
              body
            )
          }
          renderCommentProvenance={(comment, thread) =>
            thread.source === ThreadSource.Github ? (
              <BranchGitHubCommentProvenance
                comment={comment}
                linkOutGranted={GITHUB_THREAD_CAPABILITIES.linkOut}
                thread={thread}
              />
            ) : null
          }
          renderComposer={renderOrgMentionPaneComposer}
          returnFocusRef={returnFocusRef}
          threadCapabilities={(thread) =>
            thread.source === ThreadSource.Github
              ? GITHUB_THREAD_CAPABILITIES
              : pane.threadCapabilities(thread)
          }
          threads={merged.threads}
          width={width}
        />
      ) : null}
    </>
  );
}

const NO_SESSION_IDS: readonly string[] = [];

const GITHUB_THREAD_CAPABILITIES = policyCapabilities(
  CommentPolicyKey.GithubBranch
);

function policyCapabilities(
  policyKey: CommentPolicyKey
): CollectionCapabilities {
  const policy = COMMENT_SOURCE_POLICIES[policyKey];
  const granted = (grant: CapabilityGrant) =>
    grant !== CapabilityGrant.None &&
    grant !== CapabilityGrant.Mirrored &&
    grant !== CapabilityGrant.Staff;
  const can = policy.capabilities;
  return {
    anchorKinds: policy.anchorKinds,
    attach: granted(can.attach),
    commentKinds: Object.values(TraceCommentKind).filter((kind) =>
      granted(policy.commentKinds[kind])
    ),
    createThread: granted(can.createThread),
    delete: granted(can.delete),
    edit: granted(can.edit),
    linkOut: granted(can.linkOut),
    mention: granted(can.mention),
    react: granted(can.react),
    reopen: granted(can.reopen),
    reply: granted(can.reply),
    resolve: granted(can.resolve),
    retrySync: granted(can.retrySync),
  };
}

export function mergeBranchComments({
  branch,
  hasArtifact,
  scope,
  sessionCount,
  sessions,
}: {
  branch: Pick<ArtifactComments, "loadState" | "pendingDraftKeys" | "threads">;
  hasArtifact: boolean;
  scope: BranchCommentsScope;
  sessionCount: number;
  sessions: readonly SessionComments[];
}): MergedComments {
  if (!hasArtifact) {
    return {
      pendingDraftKeys: [],
      status: CommentsPaneLoadStatus.Error,
      threads: [],
    };
  }
  if (scope === "sessions") {
    return mergeSessionsComments({ sessionCount, sessions, timeline: branch });
  }
  return {
    pendingDraftKeys: mergePendingDraftKeys(branch, sessions),
    status: branch.loadState.status,
    threads: branch.threads.filter(
      (thread) =>
        thread.source === ThreadSource.Github ||
        thread.surface === CommentSurface.BranchDetail
    ),
  };
}
