"use client";

import { resolveAttributedBranchCost } from "@repo/api/src/types/branch-cost";
import { TimelinePositionScrubber } from "@repo/app/shared/components/timeline-scale-control";
import { locPerDollar } from "@repo/app/shared/lib/sessions-timeline/activity-derivations";
import { TimelineScale } from "@repo/app/shared/lib/timeline-column-clock";
import { EmptyState } from "@repo/design-system/components/ui/empty-state";
import { Skeleton } from "@repo/design-system/components/ui/skeleton";
import { cn } from "@repo/design-system/lib/utils";
import { ActivityIcon } from "lucide-react";
import { memo, type ReactNode, useId, useMemo } from "react";
import { resolveChurn } from "../../lib/sessions-timeline/preferred-loc";
import { buildSessionTimeline } from "../../lib/sessions-timeline/timeline-buckets";
import {
  DEFAULT_TIMELINE_GROUPING,
  type SessionTimeline,
} from "../../lib/sessions-timeline/timeline-model";
import { TimelineChart } from "./pr-activity-timeline-chart";
import {
  formatTimelineCompletenessDisclosure,
  resolveTimelineTraceEvidence,
  type TimelineCostEvidence,
  useTimelineCostEvidence,
} from "./pr-activity-timeline-evidence";
import { TimelineHeader } from "./pr-activity-timeline-header";
import {
  buildTimelineLegend,
  type PrActivityTimelineProps,
  resolveTimelineNoBarsMessage,
} from "./pr-activity-timeline-helpers";
import { buildTimelineHumanActorDomain } from "./timeline-human-domain";

function resolveNoSessionsState({
  className,
  sessionCount,
}: {
  className?: string;
  sessionCount: number;
}): ReactNode {
  if (sessionCount > 0) {
    return null;
  }
  return (
    <EmptyState
      className={className}
      description="No sessions have run on this branch yet."
      icon={ActivityIcon}
      size="compact"
      title="No sessions on this branch yet"
    />
  );
}

export const PrActivityTimeline = memo(function PrActivityTimeline({
  detail,
  showBranchContext = true,
  traceState,
  isLoading = false,
  actorDomain,
  activeHourStart,
  activeFraction,
  grouping = DEFAULT_TIMELINE_GROUPING,
  sessionGroupBy,
  headerControls,
  costSummary,
  scale = TimelineScale.OneHour,
  windowStart = 0,
  onGroupingChange,
  onPositionChange,
  onScaleChange,
  onWindowStartChange,
  onScrubHour,
  positionColumn,
  loc,
  children,
  className,
}: PrActivityTimelineProps) {
  const { renderedDetail, resolveCostEvidence } = useTimelineCostEvidence(
    detail,
    traceState
  );
  const domain = useMemo(
    () =>
      actorDomain ?? buildTimelineHumanActorDomain(renderedDetail, traceState),
    [actorDomain, renderedDetail, traceState]
  );
  const timeline = useMemo(
    () =>
      buildSessionTimeline(renderedDetail, domain, grouping, {
        scale,
        sessionGroupBy,
        windowStart,
      }),
    [renderedDetail, domain, grouping, scale, sessionGroupBy, windowStart]
  );
  const {
    chartableCostUsd,
    columns,
    maxTotal,
    nonBucketableSessions,
    truncatedSessions,
    startMs,
    endMs,
    fullStartMs,
    fullEndMs,
  } = timeline;
  const timingDisclosureId = useId();
  if (isLoading) {
    return <Skeleton className={cn("h-[140px] w-full", className)} />;
  }

  const sessionCount = timeline.distinctSessionCount;
  const noSessionsState = showBranchContext
    ? resolveNoSessionsState({
        className,
        sessionCount: detail.sessions.length,
      })
    : null;
  if (noSessionsState) {
    return noSessionsState;
  }

  const noBarsMessage = resolveTimelineNoBarsMessage({
    columnCount: columns.length,
    sourceSessionCount: new Set(
      detail.sessions.map(({ sessionId }) => sessionId)
    ).size,
    sessionCount,
    traceCompleteness: traceState?.aggregateCompleteness.state,
    showBranchContext,
  });
  const authoritativeCost = resolveAttributedBranchCost(renderedDetail);
  const sourceCostUnpriced = resolveAttributedBranchCost(detail) === null;
  const timingIncomplete =
    formatTimelineCompletenessDisclosure(
      nonBucketableSessions,
      truncatedSessions
    ) !== null;
  const traceEvidence = resolveTimelineTraceEvidence(traceState);
  const costEvidence = resolveCostEvidence({
    authoritativeCostUsd: authoritativeCost,
    chartableCostUsd,
    showBranchContext,
    sourceCostUnpriced,
    timingIncomplete,
    traceEvidence,
  });
  const timingDisclosure = formatTimelineCompletenessDisclosure(
    nonBucketableSessions,
    truncatedSessions,
    {
      incompleteTraceEvidence: costEvidence.incompleteTraceEvidence,
      unpricedBranch: costEvidence.unpricedBranchFallback,
    }
  );
  const disclosureId = timingDisclosure ? timingDisclosureId : undefined;
  const churn = resolveChurn(loc, detail);
  const locPerDollarValue = locPerDollar({
    churn,
    totalCostUsd: authoritativeCost,
  });
  const wallClockMs = wallClockSpanMs(fullStartMs, fullEndMs);

  const legend = buildTimelineLegend(timeline.allColumns, columns);
  const handlePositionChange = onPositionChange ?? onWindowStartChange;

  return (
    <section className={cn("bq-act", costSummary && "bq-act-cost", className)}>
      <TimelineHeader
        costEvidence={costEvidence}
        costSummary={costSummary}
        detail={detail}
        disclosureId={disclosureId}
        grouping={grouping}
        headerControls={headerControls}
        legend={legend}
        locPerDollarValue={locPerDollarValue}
        onGroupingChange={onGroupingChange}
        onScaleChange={onScaleChange}
        peakColumnCostUsd={resolvePeakColumnCost(costEvidence, timeline)}
        scale={scale}
        sessionCount={sessionCount}
        sessionGroupBy={sessionGroupBy}
        showBranchContext={showBranchContext}
        timingIncomplete={timingIncomplete}
        totalSessionCount={
          showBranchContext ? undefined : traceState?.qualifyingSessionCount
        }
        traceEvidence={traceEvidence}
        wallClockMs={wallClockMs}
      />

      {noBarsMessage ? (
        <p className="bq-act-nobars">{noBarsMessage}</p>
      ) : (
        <TimelineChart
          activeFraction={activeFraction}
          activeHourStart={activeHourStart}
          columns={columns}
          endMs={endMs}
          maxTotal={maxTotal}
          onScrubHour={onScrubHour}
          startMs={startMs}
        >
          {children}
        </TimelineChart>
      )}
      {!noBarsMessage && timeline.maxWindowStart > 0 && handlePositionChange ? (
        <TimelinePositionScrubber
          className="mt-3 flex items-center gap-3"
          leadingLabel={showBranchContext ? "Branch" : "Sessions"}
          onPositionChange={handlePositionChange}
          position={clampScrubberColumn(
            positionColumn ?? timeline.windowStart,
            timeline.totalColumns
          )}
          title={showBranchContext ? "Branch timeline position" : "Sessions"}
          totalColumns={timeline.totalColumns}
        />
      ) : null}
      {timingDisclosure ? (
        <p
          className="mt-2 text-muted-foreground text-xs"
          id={timingDisclosureId}
        >
          {timingDisclosure}
        </p>
      ) : null}
    </section>
  );
});

function clampScrubberColumn(column: number, totalColumns: number): number {
  if (!(Number.isFinite(column) && totalColumns > 0)) {
    return 0;
  }
  return Math.max(0, Math.min(totalColumns - 1, Math.round(column)));
}

function wallClockSpanMs(
  startMs: number | null,
  endMs: number | null
): number | null {
  return startMs != null && endMs != null ? endMs - startMs : null;
}

function resolvePeakColumnCost(
  costEvidence: TimelineCostEvidence,
  timeline: Pick<SessionTimeline, "peakColumnCostUsd">
): number | null {
  if (costEvidence.evidenceMissing || costEvidence.value == null) {
    return null;
  }
  return timeline.peakColumnCostUsd;
}
