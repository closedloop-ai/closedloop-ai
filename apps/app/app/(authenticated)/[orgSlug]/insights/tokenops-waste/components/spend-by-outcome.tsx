"use client";

import {
  type ClassifiedSpendOutcome,
  SPEND_OUTCOME_LABELS,
  SPEND_OUTCOME_ORDER,
  SpendOutcome,
} from "@closedloop-ai/loops-api/insights";
import type { SpendOutcomeRow } from "@repo/api/src/types/session-analytics";
import { Section } from "@repo/design-system/components/ui/layout/section";
import { SegmentedBar } from "@repo/design-system/components/ui/primitives/segmented-bar";
import { Skeleton } from "@repo/design-system/components/ui/skeleton";
import {
  formatSessions,
  formatUsd,
  formatUsdExact,
} from "@/lib/analytics/format";
import { UnavailableValue } from "@/lib/analytics/unavailable";
import { WidgetState } from "./widget-state";

const OUTCOME_BAR_CLASS: Record<ClassifiedSpendOutcome, string> = {
  [SpendOutcome.Clean]: "bg-muted-foreground/25",
  [SpendOutcome.Errored]: "bg-chart-1",
  [SpendOutcome.Unknown]: "bg-chart-3",
};

const UNAVAILABLE_REASON =
  "The session-cost read did not return for this range, so the outcome split cannot be shown.";

type OutcomeDisplayRow = {
  readonly outcome: ClassifiedSpendOutcome;
  readonly label: string;
  readonly usd: number;
  readonly sessions: number;
};

export function SpendByOutcome({
  state,
  totalSpendUsd,
  outcomes,
}: {
  readonly state: WidgetState;
  readonly totalSpendUsd: number | undefined;
  readonly outcomes: readonly SpendOutcomeRow[] | undefined;
}) {
  const ready = state === WidgetState.Ready && totalSpendUsd !== undefined;
  return (
    <Section
      description={
        ready
          ? `${formatUsd(totalSpendUsd)} of session cost in range, keyed on how each session ended. Measured, not estimated.`
          : "Session cost in range, keyed on how each session ended. Measured, not estimated."
      }
      title="Cost by session outcome"
    >
      {renderSplit({ outcomes, ready, state })}
    </Section>
  );
}

function renderSplit({
  outcomes,
  ready,
  state,
}: {
  readonly outcomes: readonly SpendOutcomeRow[] | undefined;
  readonly ready: boolean;
  readonly state: WidgetState;
}) {
  if (state === WidgetState.Loading) {
    return <Skeleton className="h-24 w-full rounded-md" />;
  }
  if (!(ready && outcomes)) {
    return <UnavailableValue reason={UNAVAILABLE_REASON} />;
  }
  const rows = orderRows(outcomes);
  const segments = rows.map((row) => ({
    colorClassName: OUTCOME_BAR_CLASS[row.outcome],
    formattedValue: formatUsd(row.usd),
    key: row.outcome,
    label: row.label,
    value: row.usd,
  }));
  const barTotal = segments.reduce((sum, segment) => sum + segment.value, 0);
  return (
    <div className="space-y-4">
      <SegmentedBar segments={segments} total={barTotal} />
      <dl className="divide-y divide-border">
        {rows.map((row) => (
          <div
            className="flex items-baseline justify-between gap-4 py-2 first:pt-0 last:pb-0"
            key={row.outcome}
          >
            <dt className="text-sm">{row.label}</dt>
            <dd className="flex shrink-0 items-baseline gap-3 tabular-nums">
              <span className="text-muted-foreground text-xs">
                {formatSessions(row.sessions)}
              </span>
              <span className="font-medium text-sm">
                {formatUsdExact(row.usd)}
              </span>
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function orderRows(rows: readonly SpendOutcomeRow[]): OutcomeDisplayRow[] {
  const byOutcome = new Map(rows.map((row) => [row.outcome, row]));
  return SPEND_OUTCOME_ORDER.map((outcome) => {
    const row = byOutcome.get(outcome);
    return {
      label: SPEND_OUTCOME_LABELS[outcome],
      outcome,
      sessions: row?.sessions ?? 0,
      usd: row?.usd ?? 0,
    };
  });
}
