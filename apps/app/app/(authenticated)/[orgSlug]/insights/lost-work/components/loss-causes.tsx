"use client";

import type { LostWorkCauseRow } from "@repo/api/src/types/session-analytics";
import { Section } from "@repo/design-system/components/ui/layout/section";
import { RankedBar } from "@repo/design-system/components/ui/primitives/ranked-bar";
import { Skeleton } from "@repo/design-system/components/ui/skeleton";
import {
  formatHours,
  formatSessions,
  minutesToHours,
  toPercent,
} from "@/lib/analytics/format";
import { WidgetUnavailable } from "@/lib/analytics/unavailable";

export const SYSTEMIC_CAUSES_UNAVAILABLE_REASON =
  "The throttle-source rollup did not load for this range, so platform causes are unavailable rather than absent.";

export const BEHAVIORAL_CAUSES_UNAVAILABLE_REASON =
  "The behavioral-cause rollup did not load for this range, so coachable causes are unavailable rather than absent.";

const SKELETON_BAR_COUNT = 3;

export const CAUSE_FALLBACK_BASIS_NOTE =
  "Shares are of the causes listed here — the class total did not load, so they do not reconcile with the totals above.";

type LossCausesProps = {
  readonly loading: boolean;
  readonly systemicCauses: readonly LostWorkCauseRow[] | null;
  readonly behavioralCauses: readonly LostWorkCauseRow[] | null;
  readonly systemicClassMinutes: number | null;
  readonly behavioralClassMinutes: number | null;
};

export function LossCauses({
  loading,
  systemicCauses,
  behavioralCauses,
  systemicClassMinutes,
  behavioralClassMinutes,
}: LossCausesProps) {
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Section
        description="Platform-caused. Nothing here belongs on a person's record."
        title="Systemic causes"
      >
        <CauseList
          classMinutes={systemicClassMinutes}
          loading={loading}
          rows={systemicCauses}
          unavailableReason={SYSTEMIC_CAUSES_UNAVAILABLE_REASON}
        />
      </Section>
      <Section
        description="Coachable. This is what a one-to-one is actually about."
        title="Behavioral patterns"
      >
        <CauseList
          classMinutes={behavioralClassMinutes}
          loading={loading}
          rows={behavioralCauses}
          unavailableReason={BEHAVIORAL_CAUSES_UNAVAILABLE_REASON}
        />
      </Section>
    </div>
  );
}

function CauseList({
  rows,
  classMinutes,
  loading,
  unavailableReason,
}: {
  readonly rows: readonly LostWorkCauseRow[] | null;
  readonly classMinutes: number | null;
  readonly loading: boolean;
  readonly unavailableReason: string;
}) {
  if (loading) {
    return (
      <div className="space-y-2">
        {Array.from({ length: SKELETON_BAR_COUNT }, (_, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: fixed-length placeholder bars
          <Skeleton className="h-20 w-full rounded-xl" key={index} />
        ))}
      </div>
    );
  }
  if (!rows) {
    return <WidgetUnavailable reason={unavailableReason} />;
  }
  if (rows.length === 0) {
    return (
      <p className="text-muted-foreground text-sm">
        No loss of this kind was recorded in range.
      </p>
    );
  }
  const denominator = resolveDenominator(rows, classMinutes);
  return (
    <div className="space-y-2">
      {rows.map((row) => (
        <RankedBar
          description={formatSessions(row.sessions)}
          key={row.key}
          label={row.label}
          percent={toPercent(row.minutes, denominator)}
          value={formatHours(minutesToHours(row.minutes))}
        />
      ))}
      {classMinutes === null ? (
        <p className="text-muted-foreground text-xs">
          {CAUSE_FALLBACK_BASIS_NOTE}
        </p>
      ) : null}
    </div>
  );
}

function resolveDenominator(
  rows: readonly LostWorkCauseRow[],
  classMinutes: number | null
): number {
  if (classMinutes !== null) {
    return classMinutes;
  }
  return rows.reduce((sum, row) => sum + row.minutes, 0);
}
