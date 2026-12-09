"use client";

import type { AgentComponentInvocationAnchor } from "@repo/api/src/types/agent-component-invocation";
import type { AgentSessionDetail } from "@repo/api/src/types/agent-session";
import { TIMELINE_SYNTHESIZED_COST_LEGEND } from "@repo/app/agents/components/detail/activity-bucket-rendering";
import { buildActivityBuckets } from "@repo/app/agents/components/detail/activity-bucket-synthesis";
import { SessionNameHeading } from "@repo/app/agents/components/detail/session-name-heading";
import {
  hasSynthesizedBucketCosts,
  resolveTimelineCostDisclosure,
} from "@repo/app/agents/components/detail/session-timeline-bar-labels";
import { SessionStatusBadge } from "@repo/app/agents/components/session-status-badges";
import { resolveSessionDetailDisplayStatus } from "@repo/app/agents/lib/session-detail-display-status";
import { resolveTimelineOwnerLabel } from "@repo/app/agents/lib/session-timeline-stacks";
import { sessionTitle } from "@repo/app/agents/lib/session-title";
import { TRACE_ROW_SELECTOR } from "@repo/app/agents/lib/trace-scroll-target";
import { getSessionSpan } from "@repo/app/shared/components/session-trace/timeline-axis";
import type { SessionTraceHandle } from "@repo/app/shared/components/session-trace/trace-contract";
import { useSessionTimelineWindow } from "@repo/app/shared/components/session-trace/use-session-timeline-window";
import { useFeatureFlagEnabledOptional } from "@repo/app/shared/feature-flags/use-feature-flag-enabled";
import { useTabParam } from "@repo/app/shared/hooks/use-tab-param";
import { computeActiveTraceRow } from "@repo/app/shared/lib/active-trace-row";
import {
  SESSION_TIMELINE_SYNTHESIZED_COST_FEATURE_FLAG_KEY,
  SESSION_TRACE_EVIDENCE_DISCLOSURE_FEATURE_FLAG_KEY,
  SESSION_TRACE_TAB_FEATURE_FLAG_KEY,
} from "@repo/app/shared/lib/feature-flags";
import { formatDuration } from "@repo/app/shared/lib/format-utils";
import { buildTraceRowInstants } from "@repo/app/shared/lib/session-trace/timeline-geometry";
import {
  UnderlineTabsList,
  UnderlineTabsTrigger,
} from "@repo/design-system/components/ui/primitives/underline-tabs";
import { Tabs, TabsContent } from "@repo/design-system/components/ui/tabs";
import type { ReactNode } from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  IDENTITY_TRACE_ROW_TRANSLATORS,
  type TraceRowBucketWindow,
  type TraceRowTranslators,
} from "../../lib/timeline-row-space";
import {
  buildActivityMarkers,
  buildLimitDotEvents,
} from "./session-activity-markers";
import { SessionActivityTimeline } from "./session-activity-timeline";
import {
  SESSION_DETAIL_TABS_WITH_TRACE,
  SESSION_DETAIL_TABS_WITHOUT_TRACE,
  SessionDetailTab,
} from "./session-detail-tabs";
import {
  composeTimelineLegend,
  resolveTimelineCoverageLegend,
  resolveTimelineTruncatedTilingLegend,
} from "./session-timeline-coverage";
import { SESSION_TIMELINE_LEGEND_ID } from "./session-timeline-header";
import {
  type SessionTraceCommentsHost,
  usePublishTraceJump,
} from "./session-trace-comments-host";
import {
  getTraceCountLabel,
  SESSION_TRACE_HEADING_ID,
} from "./session-trace-header";
import { SessionTranscriptPanel } from "./session-transcript-panel";
import { SessionTraceTab } from "./trace/session-trace-tab";
import { useTraceJump } from "./use-trace-jump";

export function SessionDetailWorkspace({
  buildTranscriptFileHref,
  getComponentHref,
  session,
  transcriptFileKey,
  invocationAnchor,
  transcriptNeverExpected,
  traceCommentsHost,
  titleActions,
}: Readonly<{
  buildTranscriptFileHref?: (fileKey: string) => string;
  getComponentHref?: (componentSlug: string) => string;
  session: AgentSessionDetail;
  transcriptFileKey?: string;
  invocationAnchor?: AgentComponentInvocationAnchor | null;
  transcriptNeverExpected?: boolean;
  traceCommentsHost: SessionTraceCommentsHost;
  titleActions?: ReactNode;
}>) {
  const [activeRow, setActiveRow] = useState<number | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const traceRef = useRef<SessionTraceHandle | null>(null);
  const rafRef = useRef<number | null>(null);
  const ignoreNextTraceScrollRef = useRef(false);
  const traceRowTranslatorsRef = useRef<TraceRowTranslators>(
    IDENTITY_TRACE_ROW_TRANSLATORS
  );
  const [traceRowTranslators, setTraceRowTranslators] =
    useState<TraceRowTranslators>(IDENTITY_TRACE_ROW_TRANSLATORS);
  const traceHasRenderedRows = traceRowTranslators.hasRenderedRows;
  const registerTraceRowTranslator = useCallback(
    (translators: TraceRowTranslators) => {
      traceRowTranslatorsRef.current = translators;
      setTraceRowTranslators(translators);
    },
    []
  );
  const isTimelineRowInReadTranscript = useCallback(
    (row: number, bucketWindow?: TraceRowBucketWindow) =>
      traceRowTranslators.toRendered(row, bucketWindow) != null,
    [traceRowTranslators]
  );
  const axis = useSessionTimelineWindow(session);
  const markers = useMemo(
    () => buildActivityMarkers(session, axis.window),
    [axis.window, session]
  );
  const limitDotEvents = useMemo(
    () => buildLimitDotEvents(session, axis.window),
    [axis.window, session]
  );
  const bucketStrip = useMemo(
    () => buildActivityBuckets(session, markers, axis.window),
    [axis.window, markers, session]
  );
  const synthesizedCostDisclosureEnabled = useFeatureFlagEnabledOptional(
    SESSION_TIMELINE_SYNTHESIZED_COST_FEATURE_FLAG_KEY
  );
  const evidenceDisclosureEnabled = useFeatureFlagEnabledOptional(
    SESSION_TRACE_EVIDENCE_DISCLOSURE_FEATURE_FLAG_KEY
  );

  const traceTabEnabled = useFeatureFlagEnabledOptional(
    SESSION_TRACE_TAB_FEATURE_FLAG_KEY
  );
  const { activeTab, setActiveTab } = useTabParam<SessionDetailTab>({
    paramName: "view",
    defaultTab: SessionDetailTab.Overview,
    validTabs: traceTabEnabled
      ? SESSION_DETAIL_TABS_WITH_TRACE
      : SESSION_DETAIL_TABS_WITHOUT_TRACE,
  });
  const titleDisplayedStatus = resolveSessionDetailDisplayStatus({
    awaitingInputSince: session.awaitingInputSince,
    endedAt: session.endedAt,
    lastActivityAt: session.lastActivityAt,
    startedAt: session.startedAt,
    status: session.status,
  });
  const timelineDisclosure = resolveTimelineCostDisclosure({
    costsSynthesized: hasSynthesizedBucketCosts(session),
    disclosureEnabled: synthesizedCostDisclosureEnabled,
    synthesized: bucketStrip.synthesized,
  });
  const timelineCoverageLegendText = resolveTimelineCoverageLegend({
    bucketCount: bucketStrip.buckets.length,
    disclosureEnabled: true,
    evidenceCoverage: session.evidenceCoverage,
  });
  const timelineTruncatedTilingLegendText =
    resolveTimelineTruncatedTilingLegend({
      bucketCount: bucketStrip.buckets.length,
      rowsTruncated: session.activitySegmentRowsTruncated,
    });
  const span = getSessionSpan(axis);
  const axisDurationLabel = formatDuration(axis.start, axis.end);
  const traceCountLabel = getTraceCountLabel(session, {
    discloseEvidence: evidenceDisclosureEnabled === true,
  });

  const cancelPendingTraceScroll = useCallback(() => {
    if (rafRef.current === null) {
      return;
    }
    globalThis.cancelAnimationFrame(rafRef.current);
    rafRef.current = null;
  }, []);

  useEffect(() => cancelPendingTraceScroll, [cancelPendingTraceScroll]);

  const { jumpToInvocationAnchor, jumpToRow, jumpToTimelineRow } = useTraceJump(
    {
      cancelPendingTraceScroll,
      ignoreNextTraceScrollRef,
      onActiveRowChange: setActiveRow,
      scrollRef,
      traceRef,
      traceRowTranslatorsRef,
    }
  );

  usePublishTraceJump(traceCommentsHost, jumpToRow);
  const reportTraceRowsRendered = traceCommentsHost.onTraceRowsRenderedChange;
  useEffect(() => {
    reportTraceRowsRendered?.(traceHasRenderedRows);
  }, [reportTraceRowsRendered, traceHasRenderedRows]);

  const handleTraceScroll = useCallback(() => {
    if (ignoreNextTraceScrollRef.current) {
      ignoreNextTraceScrollRef.current = false;
      return;
    }
    if (rafRef.current !== null) {
      return;
    }
    rafRef.current = globalThis.requestAnimationFrame(() => {
      rafRef.current = null;
      const row = computeActiveTraceRow({
        rowSelector: TRACE_ROW_SELECTOR,
        scroller: scrollRef.current,
        stickySelectors: [".sd3-stickyhead.is-sticky"],
      });
      if (row != null) {
        setActiveRow(row);
      }
    });
  }, []);

  const timelineActiveRow =
    activeRow == null
      ? null
      : traceRowTranslatorsRef.current.toTrace(activeRow);
  const traceRowInstants = useMemo(
    () => buildTraceRowInstants(session.turnItems ?? []),
    [session.turnItems]
  );
  const timelineActiveRowMs =
    timelineActiveRow == null
      ? null
      : (traceRowInstants.get(timelineActiveRow) ?? null);

  const titleBlock = (
    <header className="sd3-head">
      <div className="flex flex-wrap items-center gap-2.5">
        <SessionNameHeading session={session} title={sessionTitle(session)} />
        <SessionStatusBadge
          artifactId={session.id}
          status={titleDisplayedStatus}
        />
        {titleActions ? (
          <div className="ml-auto flex items-center gap-2">{titleActions}</div>
        ) : null}
      </div>
    </header>
  );

  const timelineStrip = (
    <SessionActivityTimeline
      activeRow={timelineActiveRow}
      activeRowMs={timelineActiveRowMs}
      axisDurationLabel={axisDurationLabel}
      barCostsUnpublished={timelineDisclosure.barCostsUnpublished}
      buckets={bucketStrip.buckets}
      costUnmeasured={timelineDisclosure.costUnmeasured}
      disabled={!traceHasRenderedRows}
      eventsTruncated={session.eventsTruncated}
      isRowInReadTranscript={isTimelineRowInReadTranscript}
      legendId={
        timelineCoverageLegendText === null &&
        timelineTruncatedTilingLegendText === null
          ? undefined
          : SESSION_TIMELINE_LEGEND_ID
      }
      limitDotEvents={limitDotEvents}
      markers={markers}
      onJump={jumpToTimelineRow}
      ownerLabel={resolveTimelineOwnerLabel(session)}
      pinChartRows
      sourceWindow={
        axis.window
          ? { endMs: axis.window.endMs, startMs: axis.window.startMs }
          : null
      }
      span={span}
      summarySession={session}
    />
  );

  const timelineLegendText = composeTimelineLegend([
    timelineDisclosure.costUnmeasured ? TIMELINE_SYNTHESIZED_COST_LEGEND : null,
    timelineCoverageLegendText,
    timelineTruncatedTilingLegendText,
  ]);
  const timelineLegend =
    timelineLegendText === null ? null : (
      <p
        className="mb-1 text-muted-foreground text-xs"
        id={SESSION_TIMELINE_LEGEND_ID}
      >
        {timelineLegendText}
      </p>
    );

  const transcriptRegion = (
    <div className="sd3-trace sd3-trace-chat">
      <SessionTranscriptPanel
        activeRow={activeRow}
        buildTranscriptFileHref={buildTranscriptFileHref}
        fallbackItems={session.turnItems}
        fileKey={transcriptFileKey}
        highlightAnchor={traceCommentsHost.highlightAnchor}
        invocationAnchor={invocationAnchor}
        onInvocationAnchorResolved={jumpToInvocationAnchor}
        onJump={jumpToRow}
        onTraceRowTranslatorChange={registerTraceRowTranslator}
        onTraceSelectionChange={traceCommentsHost.onTraceSelectionChange}
        scrollElementRef={scrollRef}
        session={session}
        traceRef={traceRef}
        transcriptNeverExpected={transcriptNeverExpected}
      />
    </div>
  );

  const overviewRegion = (
    <>
      {timelineStrip}
      {timelineLegend}

      <section aria-labelledby={SESSION_TRACE_HEADING_ID}>
        <div className="sd3-tracehead">
          <h2 className="sd3-th-title shrink-0" id={SESSION_TRACE_HEADING_ID}>
            Session Trace
          </h2>
          <span className="sd3-th-count">{traceCountLabel}</span>
        </div>
        {transcriptRegion}
      </section>
    </>
  );

  return (
    <div className="sd3">
      <div className="sd3-main">
        <div
          className="sd3-scroll"
          onScroll={handleTraceScroll}
          ref={scrollRef}
        >
          <article className="sd3-doc">
            {titleBlock}
            {traceTabEnabled ? (
              <Tabs onValueChange={setActiveTab} value={activeTab}>
                <div className="overflow-x-auto pb-1">
                  <UnderlineTabsList className="min-w-0">
                    <UnderlineTabsTrigger value={SessionDetailTab.Overview}>
                      Overview
                    </UnderlineTabsTrigger>
                    <UnderlineTabsTrigger value={SessionDetailTab.Trace}>
                      Trace
                    </UnderlineTabsTrigger>
                  </UnderlineTabsList>
                </div>
                <TabsContent value={SessionDetailTab.Overview}>
                  {overviewRegion}
                </TabsContent>
                <TabsContent value={SessionDetailTab.Trace}>
                  <SessionTraceTab
                    getComponentHref={getComponentHref}
                    sessionId={session.id}
                  />
                </TabsContent>
              </Tabs>
            ) : (
              overviewRegion
            )}
          </article>
        </div>
      </div>
    </div>
  );
}

export const DEFAULT_COMMENTS_RAIL_WIDTH = 360;
