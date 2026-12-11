"use client";

import {
  type BranchTraceResult,
  BranchTraceSessionHydrationState,
} from "@repo/api/src/types/branch-trace";
import type { TraceTextAnchor } from "@repo/api/src/types/comment";
import type { SessionTimelineDetail } from "@repo/api/src/types/document-sessions";
import {
  type SessionsTimelineComposerTargetProps,
  traceCommentDraftTarget,
} from "@repo/app/shared/components/comments/sessions/comments-scope-model";
import { TraceSessionTintProvider } from "@repo/app/shared/components/session-trace/trace-session-tint";
import { TimelineEventDotRail } from "@repo/app/shared/components/sessions-timeline/event-dot-rail";
import {
  MergedTrace,
  type TraceSessionTotal,
} from "@repo/app/shared/components/sessions-timeline/merged-trace";
import { PrActivityTimeline } from "@repo/app/shared/components/sessions-timeline/pr-activity-timeline";
import type { PreferredLoc } from "@repo/app/shared/lib/sessions-timeline/preferred-loc";
import type { TimelineActorColorDomain } from "@repo/app/shared/lib/sessions-timeline/timeline-actor-domain";
import { buildSessionTimeline } from "@repo/app/shared/lib/sessions-timeline/timeline-buckets";
import {
  resolveSessionTimelineColor,
  softTimelineColor,
} from "@repo/app/shared/lib/sessions-timeline/timeline-contributions";
import {
  DEFAULT_TIMELINE_GROUPING,
  TimelineGrouping,
  type TimelineSessionGroupBy,
} from "@repo/app/shared/lib/sessions-timeline/timeline-model";
import {
  fractionOf,
  type TimeRange,
} from "@repo/app/shared/lib/sessions-timeline/timeline-range";
import { useTracePlayhead } from "@repo/app/shared/lib/sessions-timeline/trace-playhead";
import {
  TimelineScale,
  type TimelineScale as TimelineScaleType,
} from "@repo/app/shared/lib/timeline-column-clock";
import { followTimelineWindowStart } from "@repo/app/shared/lib/timeline-scale";
import {
  TRACE_BRANCH_EVENTS_TRUNCATED_NOTE,
  traceBranchUnreadableItemsNote,
} from "@repo/app/shared/lib/trace-truncation-copy";
import type { ReactNode, RefObject } from "react";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { TimelineCostSummary } from "./pr-activity-timeline-helpers";
import {
  resolveActiveTimelineColumn,
  resolveActiveTimelineColumnStart,
  timestampForTimelineColumn,
} from "./timeline-columns";
import {
  TraceSessionCount,
  TraceSessionLinks,
  traceSessionLabel,
  useTraceSessionLinksDisclosure,
} from "./trace-session-links";

export function SessionsTimelineBody({
  busy,
  fallbackCommentTarget,
  getSessionHref,
  showBranchContext,
  loadedItems,
  onRequestMore,
  onRetryPage,
  isRetryingPage,
  detail,
  humanDomain,
  loc,
  onComposerTargetChange,
  pendingJumpAnchor,
  renderedDetail,
  scrollElementRef,
  sessionGroupBy,
  headerControls,
  costSummary,
  traceEventsTruncated,
  traceState,
  traceUnreadableItemCount,
}: SessionsTimelineComposerTargetProps & {
  busy: boolean;
  getSessionHref?: (sessionId: string) => string;
  showBranchContext: boolean;
  loadedItems: BranchTraceResult["items"];
  onRequestMore?: () => void;
  onRetryPage?: () => void;
  isRetryingPage?: boolean;
  detail: SessionTimelineDetail;
  humanDomain: TimelineActorColorDomain;
  loc?: PreferredLoc;
  pendingJumpAnchor?: TraceTextAnchor | null;
  renderedDetail: SessionTimelineDetail;
  scrollElementRef: RefObject<HTMLDivElement | null>;
  sessionGroupBy?: TimelineSessionGroupBy;
  headerControls?: ReactNode;
  costSummary?: TimelineCostSummary;
  traceEventsTruncated?: true;
  traceState: BranchTraceResult | null | undefined;
  traceUnreadableItemCount: number;
}) {
  const controller = useTracePlayhead();
  const [isTraceEndActive, setIsTraceEndActive] = useState(false);
  const [timelineGrouping, setTimelineGrouping] = useState<TimelineGrouping>(
    sessionGroupBy ? TimelineGrouping.SessionGroup : DEFAULT_TIMELINE_GROUPING
  );
  const [timelineScale, setTimelineScale] = useState<TimelineScaleType>(
    TimelineScale.OneHour
  );
  const [timelineWindowStart, setTimelineWindowStart] = useState<number | null>(
    null
  );
  const handleScrubToTimestamp = useCallback(
    (timestamp: string) => {
      setIsTraceEndActive(false);
      controller.scrubToTimestamp(timestamp);
    },
    [controller]
  );
  const handleScrubToRow = useCallback(
    (row: number, flash?: boolean) => {
      setIsTraceEndActive(false);
      controller.scrubToRow(row, flash);
    },
    [controller]
  );
  const handleScrolledToTraceEnd = useCallback(() => {
    if (onRequestMore) {
      onRequestMore();
    } else {
      setIsTraceEndActive(true);
    }
  }, [onRequestMore]);
  const handleTraceSelectionChange = useCallback(
    (anchor: TraceTextAnchor | null) => {
      const sessionId = anchor?.sessionId;
      const renderedSessionId = traceState?.sessions.some(
        (session) =>
          session.state === BranchTraceSessionHydrationState.Loaded &&
          session.identity.artifactId === sessionId
      )
        ? sessionId
        : undefined;
      if (anchor && onComposerTargetChange) {
        onComposerTargetChange(
          traceCommentDraftTarget(
            anchor,
            renderedSessionId,
            fallbackCommentTarget
          )
        );
      }
    },
    [fallbackCommentTarget, onComposerTargetChange, traceState]
  );
  useEffect(() => {
    if (pendingJumpAnchor) {
      handleScrubToRow(pendingJumpAnchor.row, true);
    }
  }, [handleScrubToRow, pendingJumpAnchor]);
  const timeline = useMemo(
    () =>
      buildSessionTimeline(renderedDetail, humanDomain, timelineGrouping, {
        scale: timelineScale,
        sessionGroupBy,
        windowStart: timelineWindowStart ?? LATEST_WINDOW_START,
      }),
    [
      renderedDetail,
      humanDomain,
      sessionGroupBy,
      timelineGrouping,
      timelineScale,
      timelineWindowStart,
    ]
  );
  useEffect(() => {
    setTimelineWindowStart((current) =>
      current === null
        ? null
        : Math.max(0, Math.min(current, timeline.maxWindowStart))
    );
  }, [timeline.maxWindowStart]);
  const handleTimelineScaleChange = useCallback(
    (nextScale: TimelineScaleType) => {
      setTimelineScale(nextScale);
      setTimelineWindowStart(null);
    },
    []
  );
  const activeHourStarts = useMemo(
    () =>
      timeline.columns
        .filter((column) => !column.isGap)
        .map((column) => column.hourStart),
    [timeline]
  );
  const sessionTotals = useMemo(() => deriveSessionTotals(detail), [detail]);
  const sessionTints = useMemo(
    () =>
      new Map(
        renderedDetail.sessions.flatMap((session) => {
          const color = resolveSessionTimelineColor({
            domain: humanDomain,
            grouping: timelineGrouping,
            session,
            sessionGroupBy,
          });
          return color ? [[session.sessionId, softTimelineColor(color)]] : [];
        })
      ),
    [humanDomain, renderedDetail.sessions, sessionGroupBy, timelineGrouping]
  );
  const range = useMemo<TimeRange | null>(() => {
    const { startMs, endMs } = timeline;
    return startMs != null && endMs != null
      ? { startMs, endMs, spanMs: Math.max(1, endMs - startMs) }
      : null;
  }, [timeline]);
  const sessionCount = timeline.distinctSessionCount;
  const sourceSessionCount = new Set(
    detail.sessions.map(({ sessionId }) => sessionId)
  ).size;
  const totalSessionCount = showBranchContext
    ? sourceSessionCount
    : (traceState?.qualifyingSessionCount ?? sourceSessionCount);
  const sessionLabel =
    sessionCount === totalSessionCount
      ? `${sessionCount} session${sessionCount === 1 ? "" : "s"}`
      : `${sessionCount} of ${totalSessionCount} sessions rendered`;
  const showSessionCount =
    showBranchContext || traceState?.qualifyingSessionCount !== null;
  const sessionLinks = useTraceSessionLinksDisclosure({
    branchId: detail.id,
    hasLinks: Boolean(getSessionHref && traceState),
    sessionCount: renderedDetail.sessions.length,
    showSessionCount,
  });
  const activeFraction = useMemo(() => {
    if (isTraceEndActive) {
      return 1;
    }
    if (!(range && controller.activeTimestamp)) {
      return null;
    }
    const timestamp = Date.parse(controller.activeTimestamp);
    return Number.isNaN(timestamp) ? null : fractionOf(range, timestamp);
  }, [isTraceEndActive, range, controller.activeTimestamp]);
  const activeTimelineColumn = useMemo(() => {
    if (isTraceEndActive) {
      return Math.max(0, timeline.totalColumns - 1);
    }
    return resolveActiveTimelineColumn({
      originMs: timeline.fullStartMs,
      scale: timelineScale,
      timestamp: controller.activeTimestamp,
      totalColumns: timeline.totalColumns,
    });
  }, [
    controller.activeTimestamp,
    isTraceEndActive,
    timeline.fullStartMs,
    timeline.totalColumns,
    timelineScale,
  ]);
  useEffect(() => {
    if (activeTimelineColumn == null) {
      return;
    }
    setTimelineWindowStart((current) =>
      followTimelineWindowStart({
        activeColumn: activeTimelineColumn,
        currentWindowStart: current ?? timeline.maxWindowStart,
        maxWindowStart: timeline.maxWindowStart,
      })
    );
  }, [activeTimelineColumn, timeline.maxWindowStart]);
  const handleTimelinePositionChange = useCallback(
    (column: number) => {
      const timestamp = timestampForTimelineColumn({
        column,
        originMs: timeline.fullStartMs,
        scale: timelineScale,
        totalColumns: timeline.totalColumns,
      });
      if (timestamp) {
        handleScrubToTimestamp(timestamp);
      }
      setTimelineWindowStart((current) =>
        followTimelineWindowStart({
          activeColumn: column,
          currentWindowStart: current ?? timeline.maxWindowStart,
          maxWindowStart: timeline.maxWindowStart,
        })
      );
    },
    [
      handleScrubToTimestamp,
      timeline.fullStartMs,
      timeline.maxWindowStart,
      timeline.totalColumns,
      timelineScale,
    ]
  );
  const activeHourStart = isTraceEndActive
    ? (timeline.columns.at(-1)?.hourStart ?? null)
    : resolveActiveTimelineColumnStart({
        fallback: controller.activeHourStart,
        originMs: timeline.fullStartMs,
        scale: timelineScale,
        timestamp: controller.activeTimestamp,
        totalColumns: timeline.totalColumns,
      });

  return (
    <div aria-busy={busy || undefined} className="bq-sessions-workspace sd3">
      <div className="sd3-main">
        <div className="bq-page-scroll sd3-scroll" ref={scrollElementRef}>
          <div className="bq-sessions-main">
            <div className="flex flex-col gap-6">
              <div className="bq-timeline-sticky">
                <PrActivityTimeline
                  activeFraction={activeFraction}
                  activeHourStart={activeHourStart}
                  actorDomain={humanDomain}
                  costSummary={costSummary}
                  detail={detail}
                  grouping={timelineGrouping}
                  headerControls={headerControls}
                  loc={loc}
                  onGroupingChange={setTimelineGrouping}
                  onPositionChange={handleTimelinePositionChange}
                  onScaleChange={handleTimelineScaleChange}
                  onScrubHour={handleScrubToTimestamp}
                  onWindowStartChange={setTimelineWindowStart}
                  positionColumn={activeTimelineColumn}
                  scale={timelineScale}
                  sessionGroupBy={sessionGroupBy}
                  showBranchContext={showBranchContext}
                  traceState={traceState}
                  windowStart={timeline.windowStart}
                >
                  <TimelineEventDotRail
                    activeColumnGrid={
                      timeline.fullStartMs == null
                        ? undefined
                        : {
                            originMs: timeline.fullStartMs,
                            scale: timelineScale,
                          }
                    }
                    activeHourStarts={activeHourStarts}
                    activeRow={controller.activeRow}
                    alignToTimelineColumns
                    commits={detail.commits ?? []}
                    mergedAt={detail.mergedAt}
                    onScrub={handleScrubToTimestamp}
                    onScrubRow={handleScrubToRow}
                    openedAt={detail.openedAt}
                    prNumber={detail.prNumber}
                    pullRequests={detail.associatedPullRequests?.items}
                    range={range}
                    traceItems={detail.mergedTrace}
                  />
                </PrActivityTimeline>
              </div>

              <div className="bq-act">
                <div className="bq-act-head">
                  <span className="bq-act-title">
                    Combined session trace
                    {showSessionCount ? (
                      <span className="bq-act-sub">
                        {" "}
                        ·{" "}
                        <TraceSessionCount
                          disclosure={sessionLinks}
                          label={sessionLabel}
                        />
                      </span>
                    ) : null}
                    {traceEventsTruncated ? (
                      <span className="bq-act-sub">
                        {" "}
                        · {TRACE_BRANCH_EVENTS_TRUNCATED_NOTE}
                      </span>
                    ) : null}
                    {traceUnreadableItemCount > 0 ? (
                      <span className="bq-act-sub">
                        {" "}
                        ·{" "}
                        {traceBranchUnreadableItemsNote(
                          traceUnreadableItemCount
                        )}
                      </span>
                    ) : null}
                  </span>
                  {sessionLinks.available && getSessionHref ? (
                    <TraceSessionLinks
                      getSessionHref={getSessionHref}
                      hidden={!sessionLinks.visible}
                      id={sessionLinks.id}
                      sessions={renderedDetail.sessions}
                    />
                  ) : null}
                </div>
                <TraceSessionTintProvider value={sessionTints}>
                  <MergedTrace
                    activeRow={controller.activeRow}
                    actorDomain={humanDomain}
                    highlightAnchor={pendingJumpAnchor}
                    isRetryingPage={isRetryingPage}
                    onJump={handleScrubToRow}
                    onRequestMore={onRequestMore}
                    onRetryPage={onRetryPage}
                    onScrolledToRow={handleScrubToRow}
                    onScrolledToTraceEnd={handleScrolledToTraceEnd}
                    onTraceSelectionChange={handleTraceSelectionChange}
                    registerScroll={controller.registerTraceScroll}
                    scrollElementRef={scrollElementRef}
                    sessionTotals={sessionTotals}
                    showBranchContext={showBranchContext}
                    traceItems={loadedItems}
                    traceOverview={detail.mergedTrace}
                    traceState={traceState}
                  />
                </TraceSessionTintProvider>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function deriveSessionTotals(
  detail: SessionTimelineDetail
): TraceSessionTotal[] {
  const totals: TraceSessionTotal[] = [];
  const observed = new Set<string>();
  for (const session of detail.sessions) {
    if (
      observed.has(session.sessionId) ||
      session.estimatedCostUsd === null ||
      !Number.isFinite(session.estimatedCostUsd) ||
      session.estimatedCostUsd < 0
    ) {
      continue;
    }
    observed.add(session.sessionId);
    totals.push({
      sessionId: session.sessionId,
      label: traceSessionLabel(session),
      totalCostUsd: session.estimatedCostUsd,
    });
  }
  return totals;
}

const LATEST_WINDOW_START = Number.MAX_SAFE_INTEGER;
