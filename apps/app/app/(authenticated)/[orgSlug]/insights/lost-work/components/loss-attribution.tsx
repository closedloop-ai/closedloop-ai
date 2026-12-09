"use client";

import {
  LossClass,
  type LostWorkTotals,
} from "@repo/api/src/types/session-analytics";
import { Section } from "@repo/design-system/components/ui/layout/section";
import { MetricCard } from "@repo/design-system/components/ui/primitives/metric-card";
import { SegmentedBar } from "@repo/design-system/components/ui/primitives/segmented-bar";
import { Skeleton } from "@repo/design-system/components/ui/skeleton";
import {
  formatCount,
  formatHours,
  formatPercent,
  formatSessions,
  minutesToHours,
  toPercent,
} from "@/lib/analytics/format";
import { WidgetUnavailable } from "@/lib/analytics/unavailable";
import { LOSS_CLASS_BAR_CLASS } from "./loss-palette";

export const TOTALS_UNAVAILABLE_REASON =
  "The session rollup did not load for this range, so these figures are unavailable rather than zero.";

const COMPOSITION_SKELETON_CLASS = "h-24 w-full rounded-md";

type LossAttributionProps = {
  readonly loading: boolean;
  readonly totals: LostWorkTotals | null;
};

export function LossAttribution({ loading, totals }: LossAttributionProps) {
  const actionableMinutes =
    totals?.minutesByClass[LossClass.Actionable] ?? null;
  const unavailable = !(loading || totals);

  return (
    <div className="grid gap-4 lg:grid-cols-12">
      <MetricCard
        className="lg:col-span-5 lg:self-start"
        detail={resolveActionableDetail(loading, totals)}
        info={{
          how: "A session that ended with a recorded error and produced no artifact, with no platform throttle behind it.",
          what: "Wall-clock lost to failures the engineer can act on.",
        }}
        label="Actionable loss"
        loading={loading}
        muted={unavailable}
        value={
          actionableMinutes === null
            ? null
            : formatHours(minutesToHours(actionableMinutes))
        }
      />
      <Section
        className="lg:col-span-7"
        description="Shown beside the coachable number, never added into it."
        title="Not attributable to the engineer"
      >
        <dl className="divide-y divide-border">
          <UnattributedRow
            caption="Rate limit, usage limit, or provider API error recorded against the run."
            loading={loading}
            minutes={totals?.minutesByClass[LossClass.Systemic] ?? null}
            sessions={totals?.sessionsByClass[LossClass.Systemic] ?? null}
            term="Systemic"
          />
          <UnattributedRow
            caption="No outcome was ever recorded, so the cause is not guessed into either side."
            loading={loading}
            minutes={totals?.minutesByClass[LossClass.Unattributed] ?? null}
            sessions={totals?.sessionsByClass[LossClass.Unattributed] ?? null}
            term="Unattributed"
          />
        </dl>
      </Section>
      <Section
        className="lg:col-span-12"
        description={resolveCompositionDescription(loading, totals)}
        title="Where the wall-clock went"
      >
        <CompositionBar loading={loading} totals={totals} />
      </Section>
    </div>
  );
}

function CompositionBar({
  loading,
  totals,
}: {
  readonly loading: boolean;
  readonly totals: LostWorkTotals | null;
}) {
  if (loading) {
    return <Skeleton className={COMPOSITION_SKELETON_CLASS} />;
  }
  if (!totals) {
    return <WidgetUnavailable reason={TOTALS_UNAVAILABLE_REASON} />;
  }
  const segments = buildCompositionSegments(totals);
  return (
    <SegmentedBar
      segments={segments}
      total={segments.reduce((sum, segment) => sum + segment.value, 0)}
    />
  );
}

function UnattributedRow({
  term,
  minutes,
  sessions,
  caption,
  loading,
}: {
  readonly term: string;
  readonly minutes: number | null;
  readonly sessions: number | null;
  readonly caption: string;
  readonly loading: boolean;
}) {
  return (
    <div className="flex items-start justify-between gap-4 py-3 first:pt-0 last:pb-0">
      <div className="min-w-0">
        <dt className="font-medium text-sm">{term}</dt>
        <dd className="text-muted-foreground text-xs">{caption}</dd>
      </div>
      <dd className="shrink-0 text-right">
        {loading ? (
          <Skeleton className="h-6 w-16 rounded" />
        ) : (
          <span className="font-semibold text-lg">
            {formatHours(minutes === null ? null : minutesToHours(minutes))}
          </span>
        )}
        {loading ? (
          <Skeleton className="mt-1 ml-auto h-4 w-20 rounded" />
        ) : (
          <div className="text-muted-foreground text-xs">
            {formatSessions(sessions)}
          </div>
        )}
      </dd>
    </div>
  );
}

function buildCompositionSegments(totals: LostWorkTotals) {
  const hoursSegment = (
    key: string,
    label: string,
    colorClassName: string,
    minutes: number
  ) => {
    const hours = minutesToHours(minutes);
    return {
      colorClassName,
      formattedValue: formatHours(hours),
      key,
      label,
      value: hours,
    };
  };
  return [
    hoursSegment(
      "productive",
      "Produced an artifact",
      LOSS_CLASS_BAR_CLASS.productive,
      totals.productiveMinutes
    ),
    hoursSegment(
      LossClass.Actionable,
      "Actionable loss",
      LOSS_CLASS_BAR_CLASS[LossClass.Actionable],
      totals.minutesByClass[LossClass.Actionable]
    ),
    hoursSegment(
      LossClass.Systemic,
      "Systemic loss",
      LOSS_CLASS_BAR_CLASS[LossClass.Systemic],
      totals.minutesByClass[LossClass.Systemic]
    ),
    hoursSegment(
      LossClass.Unattributed,
      "Unattributed",
      LOSS_CLASS_BAR_CLASS[LossClass.Unattributed],
      totals.minutesByClass[LossClass.Unattributed]
    ),
  ];
}

function resolveActionableDetail(
  loading: boolean,
  totals: LostWorkTotals | null
): string {
  if (loading) {
    return "Reading sessions";
  }
  if (!totals) {
    return TOTALS_UNAVAILABLE_REASON;
  }
  const sessions = totals.sessionsByClass[LossClass.Actionable];
  const rate = toPercent(sessions, totals.sessionCount);
  return `${formatCount(sessions)} of ${formatCount(totals.sessionCount)} sessions, a ${formatPercent(rate)} loss rate`;
}

function resolveCompositionDescription(
  loading: boolean,
  totals: LostWorkTotals | null
): string {
  if (loading || !totals) {
    return "Every session in range, split by whether it produced an artifact.";
  }
  return `${formatCount(totals.sessionCount)} sessions, ${formatHours(minutesToHours(totals.totalMinutes))} of session wall-clock in range.`;
}
