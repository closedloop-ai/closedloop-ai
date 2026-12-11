"use client";

import type { AgentSessionDetail } from "@repo/api/src/types/agent-session";
import type { TraceTextAnchor } from "@repo/api/src/types/comment";
import { SharedAnalyticsComponent } from "@repo/api/src/types/surface-analytics";
import { resolveSessionDetailDisplayStatus } from "@repo/app/agents/lib/session-detail-display-status";
import { TRANSCRIPT_FILE_PARAM } from "@repo/app/agents/lib/session-transcript-href";
import type { ArtifactCommentAddress } from "@repo/app/documents/components/artifact-activity/artifact-activity-rows";
import { ArtifactCanvasPanel } from "@repo/app/shared/components/artifact-detail-shell/artifact-canvas-panel";
import { useArtifactDetailContentOnly } from "@repo/app/shared/components/artifact-detail-shell/artifact-detail-content-only";
import { ArtifactDetailShell } from "@repo/app/shared/components/artifact-detail-shell/artifact-detail-shell";
import { ArtifactPlainPanel } from "@repo/app/shared/components/artifact-detail-shell/artifact-plain-panel";
import { useArtifactDetailTabRoute } from "@repo/app/shared/components/artifact-detail-shell/use-artifact-detail-tab-route";
import { useCommentHrefBuilder } from "@repo/app/shared/components/comments/use-comment-link-props";
import { useLinkedSearchWriter } from "@repo/app/shared/hooks/use-linked-search-writer";
import { ArtifactDetailTab } from "@repo/app/shared/lib/artifact-detail-tab";
import { useSharedComponentRenderedEvent } from "@repo/app/shared/observability/surface-analytics-context";
import { useNavigation } from "@repo/navigation/use-navigation";
import { usePath } from "@repo/navigation/use-path";
import { useSearchParamsValue } from "@repo/navigation/use-search-params-value";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  resolveSessionDetailAbsence,
  SessionDetailAbsence,
} from "./agent-session-detail-absence";
import {
  SessionDetailLoading,
  SessionDetailNotFound,
  SessionDetailProviderError,
} from "./agent-session-detail-states";
import type { AgentSessionShellViewProps } from "./agent-session-shell-view-props";
import {
  SESSION_ARTIFACT_ROUTE_CONFIG,
  SESSION_ARTIFACT_TAB_LABELS,
  SESSION_ARTIFACT_TABS,
} from "./session-artifact-routing";
import { SessionCommentsPane } from "./session-comments-pane";
import { SessionDetailTab } from "./session-detail-tabs";
import { SessionDetailWorkspace } from "./session-detail-workspace";
import { SessionShellActivity } from "./session-shell-activity";
import {
  SessionShellCollaborators,
  SessionShellDetails,
} from "./session-shell-details";
import type { SessionTraceCommentsHost } from "./session-trace-comments-host";
import { resolveTranscriptNeverExpected } from "./transcript-never-expected-from-sync-level";
import { useAddressedTraceReveal } from "./use-addressed-trace-reveal";

export function AgentSessionShellView(props: AgentSessionShellViewProps) {
  useSharedComponentRenderedEvent(
    SharedAnalyticsComponent.AgentSessionDetailView
  );
  const route = useSessionArtifactRoute();
  const searchParams = useSearchParamsValue();
  const navigation = useNavigation();
  const pathname = usePath();
  const { readLatest, replaceSearch } = useLinkedSearchWriter(
    pathname,
    searchParams,
    navigation.replace
  );
  const addressedFile = searchParams.get(TRANSCRIPT_FILE_PARAM);
  const buildHref = useCommentHrefBuilder();
  const buildCommentHref = useCallback(
    ({ threadId }: ArtifactCommentAddress) =>
      buildHref({ railTab: ArtifactDetailTab.Sessions, threadId }),
    [buildHref]
  );
  const deepLink = JSON.stringify([
    props.session?.id,
    addressedFile,
    props.invocationAnchor,
  ]);
  const previousDeepLink = useRef<string | undefined>(undefined);
  useEffect(() => {
    const isColdLoad = previousDeepLink.current === undefined;
    if (previousDeepLink.current === deepLink) {
      return;
    }
    previousDeepLink.current = deepLink;
    const params = readLatest();
    let rewritten = false;
    if (isColdLoad) {
      if (
        params.get("view") === null &&
        params.get("tab") === SessionDetailTab.Trace
      ) {
        params.set("view", SessionDetailTab.Trace);
        rewritten = true;
      }
      if (addressedFile || props.invocationAnchor) {
        params.delete(TRANSCRIPT_FILE_PARAM);
        rewritten = true;
      }
    } else if (addressedFile || props.invocationAnchor) {
      params.delete("tab");
      params.delete("view");
      rewritten = true;
    }
    if (!rewritten) {
      return;
    }
    replaceSearch(params);
  }, [
    deepLink,
    addressedFile,
    props.invocationAnchor,
    readLatest,
    replaceSearch,
  ]);

  const { session } = props;
  if (!session) {
    const absence = resolveSessionDetailAbsence({
      errorKind: props.errorKind,
      isError: props.isError ?? false,
      isLoading: props.isLoading,
    });
    if (absence === SessionDetailAbsence.Loading) {
      return <SessionDetailLoading />;
    }
    return absence === SessionDetailAbsence.ProviderError ? (
      <SessionDetailProviderError backHref={props.backHref} />
    ) : (
      <SessionDetailNotFound backHref={props.backHref} />
    );
  }
  const displayedStatus = resolveSessionDetailDisplayStatus({
    awaitingInputSince: session.awaitingInputSince,
    endedAt: session.endedAt,
    lastActivityAt: session.lastActivityAt,
    startedAt: session.startedAt,
    status: session.status,
  });

  return (
    <SessionShell
      buildCommentHref={buildCommentHref}
      detailProps={props}
      displayedStatus={displayedStatus}
      key={session.id}
      route={route}
      session={session}
    />
  );
}

function useSessionArtifactRoute() {
  return useArtifactDetailTabRoute(SESSION_ARTIFACT_ROUTE_CONFIG);
}

function SessionShell({
  buildCommentHref,
  detailProps: props,
  displayedStatus,
  route,
  session,
}: {
  buildCommentHref: (address: ArtifactCommentAddress) => string;
  detailProps: AgentSessionShellViewProps;
  displayedStatus: ReturnType<typeof resolveSessionDetailDisplayStatus>;
  route: ReturnType<typeof useSessionArtifactRoute>;
  session: AgentSessionDetail;
}) {
  const traceJump = useRef<((row: number) => void) | null>(null);
  const [traceSelection, setTraceSelection] = useState<TraceTextAnchor | null>(
    null
  );
  const [revealedAnchor, setRevealedAnchor] = useState<TraceTextAnchor | null>(
    null
  );
  const revealAnchor = useCallback((anchor: TraceTextAnchor | null) => {
    setTraceSelection(null);
    setRevealedAnchor(anchor);
  }, []);
  const clearTraceSelection = useCallback(() => setTraceSelection(null), []);
  const [traceRowsRendered, setTraceRowsRendered] = useState(false);
  const traceCommentsHost = useMemo<SessionTraceCommentsHost>(
    () => ({
      highlightAnchor: traceSelection ?? revealedAnchor,
      jumpToRowRef: traceJump,
      onTraceSelectionChange: setTraceSelection,
      onTraceRowsRenderedChange: setTraceRowsRendered,
    }),
    [revealedAnchor, traceSelection]
  );
  const contentOnly = useArtifactDetailContentOnly();
  useAddressedTraceReveal({
    threadId: props.selectedThreadId,
    enabled: contentOnly,
    traceRowsRendered,
    traceJump,
    onReveal: revealAnchor,
  });
  const addressedThreadId =
    route.activeTab === ArtifactDetailTab.Sessions
      ? props.selectedThreadId
      : null;

  return (
    <ArtifactDetailShell
      activeTab={route.activeTab}
      comments={
        <SessionCommentsPane
          addressedThreadId={addressedThreadId}
          onRevealedAnchorChange={revealAnchor}
          onTraceSelectionUsed={clearTraceSelection}
          selectTabThenReveal={route.selectTabThenReveal}
          sessionId={session.id}
          traceJump={traceJump}
          traceSelection={traceSelection}
          visible={route.activeTab === ArtifactDetailTab.Sessions}
        />
      }
      headerEnd={<SessionShellCollaborators sessionId={session.id} />}
      keepMountedTabs={[ArtifactDetailTab.Sessions]}
      onActivePanelReady={route.onActivePanelReady}
      onActiveTabChange={route.setActiveTab}
      panels={{
        [ArtifactDetailTab.Sessions]: (
          <ArtifactCanvasPanel fill label="Session">
            <SessionDetailWorkspace
              buildTranscriptFileHref={props.buildTranscriptFileHref}
              getComponentHref={props.getComponentHref}
              invocationAnchor={props.invocationAnchor}
              session={session}
              titleActions={props.titleActions}
              traceCommentsHost={traceCommentsHost}
              transcriptFileKey={props.transcriptFileKey}
              transcriptNeverExpected={resolveTranscriptNeverExpected(
                session,
                props.transcriptNeverExpected
              )}
            />
          </ArtifactCanvasPanel>
        ),
        [ArtifactDetailTab.Details]: (
          <ArtifactPlainPanel label="Session details">
            <SessionShellDetails
              artifactHrefPending={props.artifactHrefPending}
              buildArtifactHref={props.buildArtifactHref}
              displayedStatus={displayedStatus}
              getBranchHref={props.getBranchHref}
              session={session}
              transcriptNeverExpected={resolveTranscriptNeverExpected(
                session,
                props.transcriptNeverExpected
              )}
            />
          </ArtifactPlainPanel>
        ),
        [ArtifactDetailTab.Activity]: (
          <ArtifactPlainPanel label="Session activity">
            <SessionShellActivity
              buildCommentHref={buildCommentHref}
              sessionId={session.id}
            />
          </ArtifactPlainPanel>
        ),
      }}
      tabLabels={SESSION_ARTIFACT_TAB_LABELS}
      tabs={SESSION_ARTIFACT_TABS}
    />
  );
}
