"use client";

import type { SessionTimelineDetail } from "@repo/api/src/types/document-sessions";
import { TimelineScaleControl } from "@repo/app/shared/components/timeline-scale-control";
import type { TimelineScale } from "@repo/app/shared/lib/timeline-column-clock";
import { TIMELINE_SCALE_OPTIONS } from "@repo/app/shared/lib/timeline-scale";
import {
  type TimelineCostEvidence,
  type TimelineTraceEvidence,
  TRACE_EVIDENCE_CLAIM,
} from "./pr-activity-timeline-evidence";
import {
  formatHeaderCostValue,
  TimelineDurationStat,
  TimelineGroupBySelect,
  type TimelineHeaderEvidence,
  TimelineLegend,
  TimelineLocStat,
  TimelinePeakStat,
  timelineSessionLabel,
} from "./pr-activity-timeline-header-parts";
import type {
  PrActivityTimelineProps,
  TimelineLegendEntry,
} from "./pr-activity-timeline-helpers";
import { TimelineCostHeader } from "./timeline-cost-header";

export function TimelineHeader({
  costEvidence,
  costSummary,
  showBranchContext,
  detail,
  disclosureId,
  grouping,
  legend,
  locPerDollarValue,
  onGroupingChange,
  onScaleChange,
  peakColumnCostUsd,
  scale,
  sessionCount,
  sessionGroupBy,
  headerControls,
  totalSessionCount,
  timingIncomplete,
  traceEvidence,
  wallClockMs,
}: {
  costEvidence: TimelineCostEvidence;
  costSummary?: PrActivityTimelineProps["costSummary"];
  showBranchContext: boolean;
  detail: SessionTimelineDetail;
  disclosureId?: string;
  grouping: PrActivityTimelineProps["grouping"];
  legend: readonly TimelineLegendEntry[];
  locPerDollarValue: number | null;
  onGroupingChange?: PrActivityTimelineProps["onGroupingChange"];
  onScaleChange?: PrActivityTimelineProps["onScaleChange"];
  peakColumnCostUsd: number | null;
  scale: TimelineScale;
  sessionCount: number;
  sessionGroupBy?: PrActivityTimelineProps["sessionGroupBy"];
  headerControls?: PrActivityTimelineProps["headerControls"];
  totalSessionCount?: number | null;
  timingIncomplete: boolean;
  traceEvidence: TimelineTraceEvidence;
  wallClockMs: number | null;
}) {
  const scaleControl = onScaleChange ? (
    <TimelineScaleControl
      className="bq-act-scale"
      itemClassName="px-2.5"
      onValueChange={onScaleChange}
      options={TIMELINE_SCALE_OPTIONS}
      title="Timeline scale"
      value={scale}
    />
  ) : null;
  const groupBy = onGroupingChange ? (
    <TimelineGroupBySelect
      grouping={grouping}
      onGroupingChange={onGroupingChange}
      sessionGroupBy={sessionGroupBy}
      showBranchContext={showBranchContext}
    />
  ) : null;
  const traceCostUnavailable =
    TRACE_EVIDENCE_CLAIM[traceEvidence].unavailable ||
    costEvidence.evidenceMissing;
  const costUnavailable = traceCostUnavailable || costEvidence.value == null;
  const evidence: TimelineHeaderEvidence = {
    costEvidence,
    disclosureId,
    timingIncomplete,
    traceEvidence,
  };
  if (costSummary) {
    return (
      <TimelineCostHeader
        {...evidence}
        costSummary={costSummary}
        costUnavailable={costUnavailable}
        detail={detail}
        groupBy={groupBy}
        headerControls={headerControls}
        legend={legend}
        peakColumnCostUsd={peakColumnCostUsd}
        scale={scale}
        scaleControl={scaleControl}
        sessionCount={sessionCount}
        totalSessionCount={totalSessionCount}
        traceCostUnavailable={traceCostUnavailable}
        wallClockMs={wallClockMs}
      />
    );
  }
  return (
    <div className="bq-act-head">
      <div className="bq-act-head-left">
        <div className="bq-act-title-row">
          <span className="bq-act-title">
            {showBranchContext ? "PR timeline" : "Sessions"}
            {showBranchContext || totalSessionCount !== null ? (
              <span className="bq-act-sub">
                {" "}
                ·{" "}
                {timelineSessionLabel(
                  sessionCount,
                  detail.sessions,
                  totalSessionCount
                )}
              </span>
            ) : null}
          </span>
          <TimelineLegend
            costUnavailable={traceCostUnavailable}
            legend={legend}
          />
        </div>
        {scaleControl}
      </div>
      <div className="bq-act-head-right">
        <div className="bq-stats">
          <span className="bq-stat">
            <b
              aria-describedby={
                costEvidence.incomplete ? disclosureId : undefined
              }
            >
              {formatHeaderCostValue(
                costEvidence,
                traceEvidence,
                costUnavailable
              )}
            </b>{" "}
            cost
          </span>
          <TimelinePeakStat
            {...evidence}
            peakColumnCostUsd={peakColumnCostUsd}
            scale={scale}
          />
          {showBranchContext ? (
            <TimelineLocStat
              {...evidence}
              locPerDollarValue={locPerDollarValue}
            />
          ) : null}
          <TimelineDurationStat {...evidence} wallClockMs={wallClockMs} />
        </div>
        {groupBy}
      </div>
    </div>
  );
}
