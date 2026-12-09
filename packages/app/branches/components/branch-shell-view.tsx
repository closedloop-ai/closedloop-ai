"use client";

import {
  BranchDataState,
  type BranchPageDetail,
} from "@repo/api/src/types/branch";
import type { BranchSelectedPullRequestIdentity } from "@repo/api/src/types/branch-associated-pull-request";
import type { TraceTextAnchor } from "@repo/api/src/types/comment";
import { SharedAnalyticsComponent } from "@repo/api/src/types/surface-analytics";
import { ArtifactCanvasPanel } from "@repo/app/shared/components/artifact-detail-shell/artifact-canvas-panel";
import { ArtifactDetailShell } from "@repo/app/shared/components/artifact-detail-shell/artifact-detail-shell";
import { ArtifactPlainPanel } from "@repo/app/shared/components/artifact-detail-shell/artifact-plain-panel";
import { useArtifactDetailTabRoute } from "@repo/app/shared/components/artifact-detail-shell/use-artifact-detail-tab-route";
import type {
  RenderedSessions,
  TraceCommentDraftTarget,
} from "@repo/app/shared/components/comments/sessions/comments-scope-model";
import { showCommentsPaneTransiently } from "@repo/app/shared/components/comments/use-comments-pane-state";
import { SessionsTimelinePanel } from "@repo/app/shared/components/sessions-timeline/timeline-panel";
import { ArtifactDetailTab } from "@repo/app/shared/lib/artifact-detail-tab";
import { resolvePreferredLoc } from "@repo/app/shared/lib/sessions-timeline/preferred-loc";
import { useSharedComponentRenderedEvent } from "@repo/app/shared/observability/surface-analytics-context";
import {
  Alert,
  AlertDescription,
  AlertTitle,
} from "@repo/design-system/components/ui/alert";
import { EmptyState } from "@repo/design-system/components/ui/empty-state";
import { AlertCircleIcon, GitBranchIcon } from "lucide-react";
import { useCallback, useMemo, useRef, useState } from "react";
import { PageHeading } from "../../shared/components/page-heading";
import { useBranchTracePages } from "../hooks/use-branch-trace-pages";
import { BranchBackLabel } from "../lib/branch-back-href";
import { BranchDetailErrorKind } from "../lib/branch-detail-error";
import {
  BRANCH_ARTIFACT_ROUTE_CONFIG,
  BRANCH_ARTIFACT_TABS,
} from "./branch-artifact-routing";
import {
  BranchDetailLoading,
  BranchDetailNotFound,
  BranchDetailProviderError,
} from "./branch-detail-states";
import { BranchRefreshState } from "./branch-refresh-status";
import { BranchShellCollaborators } from "./branch-shell-collaborators";
import { BranchShellDetails } from "./branch-shell-details";
import type { BranchShellViewProps } from "./branch-shell-view-props";
import {
  BRANCH_COMMENTS_PANE_KEYS,
  branchTimelineCommentTarget,
} from "./comments/branch-comments-model";
import { BranchCommentsPane } from "./comments/branch-comments-pane";
import { BranchCommentsPaneToggle } from "./comments/branch-comments-pane-toggle";
import { BranchSelectedPullRequestWorkspace } from "./detail/branch-selected-pull-request-workspace";
import { BranchShellActivity } from "./detail/branch-shell-activity";

export function BranchShellView(props: BranchShellViewProps) {
  useSharedComponentRenderedEvent(SharedAnalyticsComponent.BranchDetailPage);
  return <BranchShell {...props} key={props.branchId} />;
}

function BranchShell(props: BranchShellViewProps) {
  const { branchId, detail, getArtifactHref, queryIdentity } = props;
  const route = useArtifactDetailTabRoute(BRANCH_ARTIFACT_ROUTE_CONFIG);
  const [selectedPullRequest, setSelectedPullRequest] =
    useState<BranchSelectedPullRequestIdentity | null>(null);
  const scrollElementRef = useRef<HTMLDivElement | null>(null);
  const fallbackToggleRef = useRef<HTMLButtonElement>(null);
  const toggleRef = props.commentsControl?.toggleRef ?? fallbackToggleRef;
  const [selectedPullRequestKey, setSelectedPullRequestKey] = useState<
    string | null
  >(null);
  const [renderedSessions, setRenderedSessions] =
    useState<RenderedSessions>(NO_RENDERED_SESSIONS);
  const [composerTarget, setComposerTarget] =
    useState<TraceCommentDraftTarget | null>(null);
  const [pendingJumpAnchor, setPendingJumpAnchor] =
    useState<TraceTextAnchor | null>(null);
  const onCommentsContextChange = useCallback(
    (context: { pullRequestKey: string | null }) =>
      setSelectedPullRequestKey(context.pullRequestKey),
    []
  );
  const onComposerTargetChange = useCallback(
    (target: TraceCommentDraftTarget | null) => {
      setComposerTarget(target);
      if (target) {
        showCommentsPaneTransiently(BRANCH_COMMENTS_PANE_KEYS.sessions.open);
      }
    },
    []
  );
  const traceQuery = useBranchTracePages(
    detail?.id ?? "",
    {
      enabled:
        Boolean(detail?.id) && route.activeTab === ArtifactDetailTab.Sessions,
    },
    queryIdentity
  );
  const detailId = detail?.id ?? "";
  const fallbackCommentTarget = useMemo(
    () => branchTimelineCommentTarget(detailId),
    [detailId]
  );

  if (!detail || isWholePageBranchState(detail.dataState)) {
    return <BranchDetailFallback {...props} />;
  }
  const preferredLoc = resolvePreferredLoc(detail);

  return (
    <>
      <PageHeading>{detail.branchName}</PageHeading>
      <BranchRefreshErrorAlert
        className="mx-5 mt-3"
        refreshState={props.refreshState}
      />
      <ArtifactDetailShell
        activeTab={route.activeTab}
        comments={
          <BranchCommentsPane
            activeTab={route.activeTab}
            addressedThreadId={props.selectedThreadId}
            branchArtifactId={detail.artifactId ?? null}
            composerTarget={composerTarget}
            onRevealTraceAnchor={setPendingJumpAnchor}
            onSelectPullRequest={setSelectedPullRequest}
            renderedSessions={renderedSessions}
            returnFocusRef={toggleRef}
            selectedPullRequestKey={selectedPullRequestKey}
            selectTabThenReveal={route.selectTabThenReveal}
          />
        }
        headerEnd={
          <>
            <BranchShellCollaborators branchId={detail.id} />
            {props.commentsControl ? null : (
              <BranchCommentsPaneToggle toggleRef={fallbackToggleRef} />
            )}
          </>
        }
        keepMountedTabs={[ArtifactDetailTab.Artifact]}
        key={detail.id}
        onActivePanelReady={route.onActivePanelReady}
        onActiveTabChange={route.setActiveTab}
        panels={{
          [ArtifactDetailTab.Artifact]: (
            <ArtifactCanvasPanel label="Branch">
              <BranchSelectedPullRequestWorkspace
                branchId={branchId}
                detail={detail}
                getArtifactHref={getArtifactHref}
                githubConnect={props.githubConnect}
                key={detail.id}
                onCommentsContextChange={onCommentsContextChange}
                onRefreshDetails={props.onRefreshDetails}
                onSelectionChange={setSelectedPullRequest}
                queryIdentity={queryIdentity}
                selection={selectedPullRequest}
              />
            </ArtifactCanvasPanel>
          ),
          [ArtifactDetailTab.Details]: (
            <ArtifactPlainPanel label="Branch details">
              <BranchShellDetails
                detail={detail}
                getArtifactHref={getArtifactHref}
                getSessionHref={props.getSessionHref}
                loc={preferredLoc}
              />
            </ArtifactPlainPanel>
          ),
          [ArtifactDetailTab.Sessions]: (
            <div className="flex min-h-0 flex-1 overflow-hidden">
              <SessionsTimelinePanel
                detail={detail}
                fallbackCommentTarget={fallbackCommentTarget}
                getSessionHref={props.getSessionHref}
                loc={preferredLoc}
                onComposerTargetChange={onComposerTargetChange}
                onRenderedSessionsChange={setRenderedSessions}
                pendingJumpAnchor={pendingJumpAnchor}
                scrollElementRef={scrollElementRef}
                trace={{
                  data: traceQuery.data,
                  isLoading: traceQuery.isLoading,
                  loadMore: traceQuery.loadMore,
                  retryPage: traceQuery.isFetchNextPageError
                    ? traceQuery.retryPage
                    : undefined,
                  isRetrying: traceQuery.isFetchingNextPage,
                  hasMore: traceQuery.hasNextPage,
                }}
              />
            </div>
          ),
          [ArtifactDetailTab.Activity]: (
            <ArtifactPlainPanel label="Branch activity">
              <BranchShellActivity branchId={detail.id} />
            </ArtifactPlainPanel>
          ),
        }}
        tabs={BRANCH_ARTIFACT_TABS}
      />
    </>
  );
}

function BranchDetailFallback({
  backHref,
  backLabel = BranchBackLabel.Branches,
  detail,
  errorKind,
  isError,
  isLoading,
  refreshState,
}: BranchShellViewProps) {
  if (!detail) {
    if (isLoading) {
      return <BranchDetailLoading />;
    }
    return isError && errorKind !== BranchDetailErrorKind.NotPresent ? (
      <BranchDetailProviderError backHref={backHref} backLabel={backLabel} />
    ) : (
      <BranchDetailNotFound backHref={backHref} backLabel={backLabel} />
    );
  }
  return (
    <div className="bq-page-scroll min-h-0 flex-1 overflow-auto px-5 py-4">
      <PageHeading>{detail.branchName}</PageHeading>
      <BranchRefreshErrorAlert className="mb-3" refreshState={refreshState} />
      {detail.dataState === BranchDataState.AwaitingSync ? (
        <EmptyState
          description="Branch data is being synchronized. Refresh this page after sync completes."
          icon={GitBranchIcon}
          title="Branch sync in progress"
        />
      ) : (
        <EmptyState
          description="The provider no longer reports this branch. It may have been deleted, renamed, or become unavailable."
          icon={AlertCircleIcon}
          title="Branch no longer present"
        />
      )}
    </div>
  );
}

const NO_RENDERED_SESSIONS = {
  coverageNote: null,
  sessionIds: [],
} as const satisfies RenderedSessions;

function isWholePageBranchState(dataState: BranchPageDetail["dataState"]) {
  return (
    dataState === BranchDataState.AwaitingSync ||
    dataState === BranchDataState.NotPresent
  );
}

function BranchRefreshErrorAlert({
  className,
  refreshState,
}: {
  className: string;
  refreshState: BranchShellViewProps["refreshState"];
}) {
  if (refreshState !== BranchRefreshState.Error) {
    return null;
  }
  return (
    <Alert className={className} variant="error">
      <AlertTitle>Latest branch details unavailable</AlertTitle>
      <AlertDescription>
        Showing the most recent branch details we could load. Newer provider
        data may not appear yet.
      </AlertDescription>
    </Alert>
  );
}
