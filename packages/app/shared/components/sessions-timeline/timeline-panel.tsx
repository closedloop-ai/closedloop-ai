"use client";

import {
  type BranchTraceResult,
  BranchTraceSessionHydrationState,
} from "@repo/api/src/types/branch-trace";
import type { BranchTracePageResult } from "@repo/api/src/types/branch-trace-paging";
import type { SessionTimelineDetail } from "@repo/api/src/types/document-sessions";
import type {
  SessionsTimelineComposerTargetProps,
  SessionsTimelineRailProps,
} from "@repo/app/shared/components/comments/sessions/comments-scope-model";
import type { PreferredLoc } from "@repo/app/shared/lib/sessions-timeline/preferred-loc";
import type { TimelineSessionGroupBy } from "@repo/app/shared/lib/sessions-timeline/timeline-model";
import {
  traceWithPartialSessions,
  unreadableTraceItemCount,
} from "@repo/app/shared/lib/sessions-timeline/trace-partial-sessions";
import { TracePlayheadProvider } from "@repo/app/shared/lib/sessions-timeline/trace-playhead";
import { Skeleton } from "@repo/design-system/components/ui/skeleton";
import type { ReactNode, RefObject } from "react";
import { useEffect, useMemo, useState } from "react";
import { useTimelineCostEvidence } from "./pr-activity-timeline-evidence";
import type { TimelineCostSummary } from "./pr-activity-timeline-helpers";
import { SessionsTimelineBody } from "./timeline-body";
import { buildTimelineHumanActorDomain } from "./timeline-human-domain";
import {
  type SessionsTimelinePanelStateProps,
  SessionsTimelinePanelStateView,
} from "./timeline-panel-states";

export type SessionsTimelinePanelProps = SessionsTimelinePanelStateProps &
  SessionsTimelineRailProps & {
    detail: SessionTimelineDetail;
    showBranchContext?: boolean;
    sessionGroupBy?: TimelineSessionGroupBy;
    headerControls?: ReactNode;
    costSummary?: TimelineCostSummary;
    loc?: PreferredLoc;
    getSessionHref?: (sessionId: string) => string;
    onRetry?: () => void;
    scrollElementRef: RefObject<HTMLDivElement | null>;
    trace: {
      data: BranchTracePageResult | null | undefined;
      isLoading: boolean;
      loadMore?: () => void;
      retryPage?: () => void;
      isRetrying?: boolean;
      hasMore?: boolean;
    };
  };

export const TIMELINE_NOT_LOADED_COVERAGE_NOTE =
  "Session comment coverage is unavailable until the timeline loads.";

export function SessionsTimelinePanel({
  detail,
  getSessionHref,
  showBranchContext = true,
  loc,
  onRenderedSessionsChange,
  onRetry,
  stateContent,
  pendingJumpAnchor,
  scrollElementRef,
  sessionGroupBy,
  headerControls,
  costSummary,
  state,
  trace,
  ...composerTarget
}: SessionsTimelinePanelProps & SessionsTimelineComposerTargetProps) {
  const {
    items,
    overviewItems,
    sessions,
    qualifyingSessionCount,
    completeness,
    aggregateCompleteness,
  } = trace.data ?? {};
  const fullItems = overviewItems ?? items;
  const overview = useMemo<BranchTraceResult | null>(() => {
    if (
      !(fullItems && sessions) ||
      qualifyingSessionCount === undefined ||
      !completeness ||
      !aggregateCompleteness
    ) {
      return null;
    }
    return {
      items: fullItems,
      sessions,
      qualifyingSessionCount,
      completeness,
      aggregateCompleteness,
    };
  }, [
    fullItems,
    sessions,
    qualifyingSessionCount,
    completeness,
    aggregateCompleteness,
  ]);
  const traceResult = useMemo(
    () => traceWithPartialSessions(overview),
    [overview]
  );
  const loadedItems = useMemo(() => {
    const loaded = traceWithPartialSessions(trace.data);
    return loaded?.items ?? [];
  }, [trace.data]);
  const detailWithTrace = useMemo<SessionTimelineDetail>(
    () => ({ ...detail, mergedTrace: [...(traceResult?.items ?? [])] }),
    [detail, traceResult]
  );
  const humanDomain = useMemo(
    () => buildTimelineHumanActorDomain(detailWithTrace, traceResult),
    [detailWithTrace, traceResult]
  );
  const { renderedDetail } = useTimelineCostEvidence(
    detailWithTrace,
    traceResult
  );
  const hostState =
    state === "ready" && trace.isLoading && trace.data == null
      ? "loading"
      : state;
  const resolvedState = hostState ?? (trace.isLoading ? "loading" : "ready");
  const [timelineMounted, setTimelineMounted] = useState(
    resolvedState === "ready"
  );
  const refreshing =
    resolvedState === "loading" && timelineMounted && traceResult != null;
  const showsTimeline = resolvedState === "ready" || refreshing;
  if (showsTimeline !== timelineMounted) {
    setTimelineMounted(showsTimeline);
  }
  useEffect(() => {
    const traceState = traceResult;
    if (state !== undefined && state !== "ready" && !refreshing) {
      onRenderedSessionsChange?.({
        coverageNote:
          state === "empty" ? null : TIMELINE_NOT_LOADED_COVERAGE_NOTE,
        sessionIds: [],
      });
      return;
    }
    if (!traceState) {
      onRenderedSessionsChange?.({
        coverageNote: TIMELINE_NOT_LOADED_COVERAGE_NOTE,
        sessionIds: [],
      });
      return;
    }
    const sessionIds = traceState.sessions
      .filter(
        (session) => session.state === BranchTraceSessionHydrationState.Loaded
      )
      .map((session) => session.identity.artifactId);
    const withheldSessions =
      traceState.qualifyingSessionCount === null ||
      sessionIds.length < traceState.qualifyingSessionCount;
    onRenderedSessionsChange?.({
      coverageNote: withheldSessions
        ? "Comments are shown only for Sessions rendered in this incomplete timeline."
        : null,
      sessionIds,
    });
  }, [onRenderedSessionsChange, refreshing, state, traceResult]);
  if (!showsTimeline) {
    if (resolvedState === "loading") {
      return <Skeleton className="mt-3 h-[420px] w-full" />;
    }
    return (
      <SessionsTimelinePanelStateView
        content={
          resolvedState === "empty" ? undefined : stateContent?.[resolvedState]
        }
        onRetry={onRetry}
        state={resolvedState}
      />
    );
  }
  return (
    <TracePlayheadProvider traceItems={detailWithTrace.mergedTrace}>
      <SessionsTimelineBody
        {...composerTarget}
        busy={refreshing}
        costSummary={costSummary}
        detail={detailWithTrace}
        getSessionHref={getSessionHref}
        headerControls={headerControls}
        humanDomain={humanDomain}
        isRetryingPage={trace.isRetrying}
        key={detail.id}
        loadedItems={loadedItems}
        loc={loc}
        onRequestMore={trace.hasMore ? trace.loadMore : undefined}
        onRetryPage={trace.retryPage}
        pendingJumpAnchor={pendingJumpAnchor}
        renderedDetail={renderedDetail}
        scrollElementRef={scrollElementRef}
        sessionGroupBy={sessionGroupBy}
        showBranchContext={showBranchContext}
        traceEventsTruncated={traceResult?.completeness.eventsTruncated}
        traceState={traceResult}
        traceUnreadableItemCount={unreadableTraceItemCount(traceResult)}
      />
    </TracePlayheadProvider>
  );
}
