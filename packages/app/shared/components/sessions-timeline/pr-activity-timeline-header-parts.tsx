"use client";

import type { SessionTimelineDetail } from "@repo/api/src/types/document-sessions";
import { TimelineGroupByControl } from "@repo/app/shared/components/timeline-group-by-control";
import { TimelinePeakBucketFact } from "@repo/app/shared/components/timeline-peak-bucket-fact";
import { useFeatureFlagEnabledOptional } from "@repo/app/shared/feature-flags/use-feature-flag-enabled";
import { BRANCH_DETAIL_METRIC_HONESTY_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import { formatDurationMs } from "@repo/app/shared/lib/format-duration-ms";
import {
  formatCostPrecise,
  formatLocPerDollar,
} from "@repo/app/shared/lib/format-utils";
import { formatCompactDurationMs } from "@repo/app/shared/lib/sessions-timeline/format-compact-duration-ms";
import type { TimelineScale } from "@repo/app/shared/lib/timeline-column-clock";
import {
  DEFAULT_TIMELINE_GROUPING,
  TIMELINE_GROUPING_OPTIONS,
  TimelineGrouping,
} from "../../lib/sessions-timeline/timeline-model";
import {
  formatTimelineEvidenceValue,
  TIMELINE_UNAVAILABLE_VALUE,
  type TimelineCostEvidence,
  type TimelineTraceEvidence,
} from "./pr-activity-timeline-evidence";
import {
  formatTimelineSegmentCost,
  hasLocPerDollarRatio,
  type PrActivityTimelineProps,
  type TimelineLegendEntry,
} from "./pr-activity-timeline-helpers";

export type TimelineHeaderEvidence = {
  costEvidence: TimelineCostEvidence;
  disclosureId?: string;
  timingIncomplete: boolean;
  traceEvidence: TimelineTraceEvidence;
};

export function TimelineLegend({
  costUnavailable,
  legend,
}: {
  costUnavailable: boolean;
  legend: readonly TimelineLegendEntry[];
}) {
  return (
    <div className="bq-act-legend">
      {legend.map((entry) => (
        <span
          className="bq-lg"
          data-in-view={entry.inView ? "true" : "false"}
          key={entry.key}
          title={`${entry.label} · ${
            costUnavailable
              ? TIMELINE_UNAVAILABLE_VALUE
              : formatTimelineSegmentCost({
                  costUnavailable: entry.costUnavailable,
                  value: entry.total,
                })
          }`}
        >
          <span
            className="bq-lg-sw"
            style={{
              background: entry.color,
            }}
          />
          <span className="bq-lg-name">{entry.label}</span>
        </span>
      ))}
    </div>
  );
}

export function formatHeaderCostValue(
  costEvidence: TimelineCostEvidence,
  traceEvidence: TimelineTraceEvidence,
  costUnavailable: boolean
): string {
  return formatTimelineEvidenceValue(
    costEvidence.value == null ? "—" : formatCostPrecise(costEvidence.value),
    traceEvidence,
    {
      incomplete: costEvidence.incomplete,
      unavailable: costUnavailable,
    }
  );
}

export function TimelinePeakStat({
  costEvidence,
  disclosureId,
  peakColumnCostUsd,
  scale,
  timingIncomplete,
  traceEvidence,
}: TimelineHeaderEvidence & {
  peakColumnCostUsd: number | null;
  scale: TimelineScale;
}) {
  return (
    <span className="bq-stat">
      <TimelinePeakBucketFact
        costUsd={peakColumnCostUsd}
        describedBy={
          timingIncomplete || costEvidence.incompleteTraceEvidence
            ? disclosureId
            : undefined
        }
        explainsFullSession={false}
        markValue={(formatted) =>
          formatTimelineEvidenceValue(formatted, traceEvidence, {
            incomplete: timingIncomplete,
          })
        }
        scale={scale}
      />
    </span>
  );
}

export function TimelineDurationStat({
  costEvidence,
  disclosureId,
  timingIncomplete,
  traceEvidence,
  wallClockMs,
}: TimelineHeaderEvidence & { wallClockMs: number | null }) {
  const honest = useFeatureFlagEnabledOptional(
    BRANCH_DETAIL_METRIC_HONESTY_FEATURE_FLAG_KEY
  );
  const format = honest ? formatCompactDurationMs : formatDurationMs;
  return (
    <span className="bq-stat">
      <span className="sr-only">Duration: </span>
      <b
        aria-describedby={
          timingIncomplete || costEvidence.incompleteTraceEvidence
            ? disclosureId
            : undefined
        }
      >
        {formatTimelineEvidenceValue(
          wallClockMs == null ? "—" : format(wallClockMs),
          traceEvidence,
          {
            incomplete: timingIncomplete,
            unavailable:
              costEvidence.evidenceMissing ||
              (wallClockMs == null && timingIncomplete),
          }
        )}
      </b>
    </span>
  );
}

export function TimelineLocStat({
  costEvidence,
  disclosureId,
  locPerDollarValue,
  traceEvidence,
}: TimelineHeaderEvidence & { locPerDollarValue: number | null }) {
  const locPerDollarLabel = formatTimelineEvidenceValue(
    formatLocPerDollar(locPerDollarValue),
    traceEvidence,
    {
      incomplete: costEvidence.unpricedBranchFallback,
      unavailable: costEvidence.evidenceMissing,
    }
  );
  return (
    <span className="bq-stat bq-stat-loc">
      <b
        aria-describedby={
          costEvidence.incompleteTraceEvidence ||
          costEvidence.unpricedBranchFallback
            ? disclosureId
            : undefined
        }
      >
        {locPerDollarLabel}
      </b>
      {hasLocPerDollarRatio(
        locPerDollarValue,
        traceEvidence,
        costEvidence.evidenceMissing
      )
        ? " LOC/$"
        : null}
    </span>
  );
}

export function TimelineGroupBySelect({
  grouping,
  onGroupingChange,
  sessionGroupBy,
  showBranchContext,
}: {
  grouping: PrActivityTimelineProps["grouping"];
  onGroupingChange: NonNullable<PrActivityTimelineProps["onGroupingChange"]>;
  sessionGroupBy?: PrActivityTimelineProps["sessionGroupBy"];
  showBranchContext: boolean;
}) {
  return (
    <TimelineGroupByControl
      onValueChange={onGroupingChange}
      options={
        sessionGroupBy
          ? [
              {
                label: sessionGroupBy.label,
                value: TimelineGrouping.SessionGroup,
              },
              ...TIMELINE_GROUPING_OPTIONS,
            ]
          : TIMELINE_GROUPING_OPTIONS
      }
      title={showBranchContext ? "Group branch timeline bars by" : "Group by"}
      triggerClassName="h-[34px] w-[184px]"
      value={grouping ?? DEFAULT_TIMELINE_GROUPING}
    />
  );
}

export function timelineSessionLabel(
  renderedCount: number,
  sourceSessions: SessionTimelineDetail["sessions"],
  qualifyingSessionCount?: number | null
): string {
  const totalCount =
    qualifyingSessionCount ??
    new Set(sourceSessions.map(({ sessionId }) => sessionId)).size;
  if (renderedCount === totalCount) {
    return `${renderedCount} session${renderedCount === 1 ? "" : "s"}`;
  }
  return `${renderedCount} of ${totalCount} sessions`;
}
