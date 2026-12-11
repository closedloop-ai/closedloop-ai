"use client";

import { BranchMetricDisclosure } from "@repo/api/src/types/branch-metrics";
import type { SessionTimelineDetail } from "@repo/api/src/types/document-sessions";
import { formatCostPrecise } from "@repo/app/shared/lib/format-utils";
import type { TimelineScale } from "@repo/app/shared/lib/timeline-column-clock";
import type { ReactNode } from "react";
import { SessionCostSummary } from "../session-cost/session-cost-summary";
import {
  formatTimelineEvidenceValue,
  TIMELINE_UNAVAILABLE_VALUE,
} from "./pr-activity-timeline-evidence";
import {
  formatHeaderCostValue,
  TimelineDurationStat,
  type TimelineHeaderEvidence,
  TimelineLegend,
  TimelinePeakStat,
  timelineSessionLabel,
} from "./pr-activity-timeline-header-parts";
import type {
  TimelineCostSummary,
  TimelineLegendEntry,
} from "./pr-activity-timeline-helpers";

export function TimelineCostHeader({
  costSummary,
  costUnavailable,
  detail,
  groupBy,
  headerControls,
  legend,
  peakColumnCostUsd,
  scale,
  scaleControl,
  sessionCount,
  totalSessionCount,
  traceCostUnavailable,
  wallClockMs,
  ...evidence
}: TimelineHeaderEvidence & {
  costSummary: TimelineCostSummary;
  costUnavailable: boolean;
  detail: SessionTimelineDetail;
  groupBy: ReactNode;
  headerControls?: ReactNode;
  legend: readonly TimelineLegendEntry[];
  peakColumnCostUsd: number | null;
  scale: TimelineScale;
  scaleControl: ReactNode;
  sessionCount: number;
  totalSessionCount?: number | null;
  traceCostUnavailable: boolean;
  wallClockMs: number | null;
}) {
  const sessionCountLabel = timelineSessionLabel(
    sessionCount,
    detail.sessions,
    totalSessionCount
  );
  const { knownCount, knownUsd, partial } = knownSessionsCost(detail.sessions);
  const costValue = formatHeaderCostValue(
    evidence.costEvidence,
    evidence.traceEvidence,
    costUnavailable
  );
  const estimatedValue = formatTimelineEvidenceValue(
    formatCostPrecise(knownUsd),
    evidence.traceEvidence,
    {
      incomplete: partial,
      unavailable: traceCostUnavailable || knownCount === 0,
    }
  );
  const headlineValue = costSummary.attributed
    ? markPartialWhen(costValue, partial)
    : estimatedValue;
  return (
    <div className="bq-act-head bq-act-head-cost">
      <div className="bq-act-head-left">
        <div className="bq-act-title-row">
          <span className="bq-act-title">Sessions</span>
          {headerControls}
          {scaleControl}
          <TimelinePeakStat
            {...evidence}
            peakColumnCostUsd={peakColumnCostUsd}
            scale={scale}
          />
        </div>
        <div className="bq-act-controls">
          {groupBy}
          <TimelineLegend
            costUnavailable={traceCostUnavailable}
            legend={legend}
          />
        </div>
      </div>
      <div className="bq-act-head-right">
        <SessionCostSummary
          attributedValue={headlineValue}
          breakdown={costSummary.breakdown}
          describedBy={
            evidence.costEvidence.incomplete ? evidence.disclosureId : undefined
          }
          disclosure={
            partial ? BranchMetricDisclosure.CostIncomplete : undefined
          }
          duration={
            <TimelineDurationStat {...evidence} wallClockMs={wallClockMs} />
          }
          estimatedValue={costSummary.attributed ? estimatedValue : undefined}
          sessionCountLabel={sessionCountLabel}
        />
      </div>
    </div>
  );
}

function knownSessionsCost(sessions: SessionTimelineDetail["sessions"]): {
  knownCount: number;
  knownUsd: number;
  partial: boolean;
} {
  let knownCount = 0;
  let knownUsd = 0;
  let partial = false;
  for (const session of new Map(
    sessions.map((row) => [row.sessionId, row])
  ).values()) {
    if (session.estimatedCostUsd === null) {
      partial = true;
    } else {
      knownCount += 1;
      knownUsd += session.estimatedCostUsd;
    }
  }
  return { knownCount, knownUsd, partial };
}

function markPartialWhen(value: string, partial: boolean): string {
  return !partial ||
    value === TIMELINE_UNAVAILABLE_VALUE ||
    value === "—" ||
    value.endsWith("*")
    ? value
    : `${value}*`;
}
