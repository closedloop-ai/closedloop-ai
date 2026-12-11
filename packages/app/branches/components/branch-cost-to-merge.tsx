"use client";

import type { BranchPageDetail } from "@repo/api/src/types/branch";
import { resolveAttributedBranchCost } from "@repo/api/src/types/branch-cost";
import type {
  BranchMetricDisclosure,
  BranchMetricResult,
} from "@repo/api/src/types/branch-metrics";
import {
  BranchVisibleLifecyclePhase,
  type BranchVisibleLifecyclePhase as VisiblePhase,
} from "@repo/api/src/types/branch-phase-attribution";
import { useFeatureFlagEnabledOptional } from "@repo/app/shared/feature-flags/use-feature-flag-enabled";
import { BRANCH_DETAIL_METRIC_HONESTY_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import { formatDurationMs } from "@repo/app/shared/lib/format-duration-ms";
import { formatCost } from "@repo/app/shared/lib/format-utils";
import { largestRemainderPercents } from "@repo/app/shared/lib/percent-shares";
import { getActivityPhaseDisplay } from "@repo/app/shared/lib/sessions-timeline/activity-taxonomy-display";
import { formatCompactDurationMs } from "@repo/app/shared/lib/sessions-timeline/format-compact-duration-ms";
import {
  type DisplayableBranchMetricValue,
  displayableBranchMetricValue,
  isDisplayableBranchMetricNumber,
  shippedClampedBranchMetricValue,
} from "../lib/branch-metric-value";

export type BranchCostToMergeProps = {
  detail: BranchPageDetail;
  /** @deprecated PR selection never suppresses Branch-lifetime phase costs. */
  suppressSplits?: boolean;
};

const VISIBLE_PHASES: readonly VisiblePhase[] = [
  BranchVisibleLifecyclePhase.Build,
  BranchVisibleLifecyclePhase.Review,
  BranchVisibleLifecyclePhase.Rework,
];

type CostRow = {
  costUsd: number;
  disclosure?: BranchMetricDisclosure;
  durationMs: number;
  key: VisiblePhase;
  label: string;
  partial: boolean;
};

export function BranchCostToMerge({ detail }: BranchCostToMergeProps) {
  const honest = useFeatureFlagEnabledOptional(
    BRANCH_DETAIL_METRIC_HONESTY_FEATURE_FLAG_KEY
  );
  const metrics = detail.canonicalMetrics;
  let rows: CostRow[] | null = null;
  if (metrics) {
    rows = honest
      ? honestPhaseRows(detail, metrics.phaseCostUsd)
      : shippedPhaseRows(detail, metrics.phaseCostUsd);
  }
  const total =
    (honest
      ? displayableBranchMetricValue(metrics?.totalCostUsd)
      : shippedClampedBranchMetricValue(metrics?.totalCostUsd)) ??
    splitlessAttributedTotal(detail, rows);

  return (
    <section className="bq-costbd">
      <div className="bq-sec-head">
        <span className="bq-sec-title">{BRANCH_COST_BREAKDOWN_TITLE}</span>
        <span className="bq-sec-count">{costHeaderLabel(total)}</span>
      </div>
      <CostBreakdownBody
        formatDuration={honest ? formatCompactDurationMs : formatDurationMs}
        rows={rows}
        total={total}
      />
    </section>
  );
}

function CostBreakdownBody({
  formatDuration,
  rows,
  total,
}: {
  formatDuration: (ms: number) => string;
  rows: CostRow[] | null;
  total: DisplayableBranchMetricValue | null;
}) {
  if (!(rows && total)) {
    if (isPricedBranchCost(total)) {
      return <PartialCostLegend disclosures={partialDisclosures([], total)} />;
    }
    return (
      <>
        <p className="bq-costbd-foot">
          {BRANCH_COST_BREAKDOWN_EVIDENCE_UNAVAILABLE}
        </p>
        <PartialCostLegend disclosures={partialDisclosures([], total)} />
      </>
    );
  }
  if (!isPricedBranchCost(total)) {
    return (
      <>
        <p className="bq-costbd-foot">{BRANCH_COST_BREAKDOWN_NO_PRICED_COST}</p>
        <PartialCostLegend disclosures={partialDisclosures([], total)} />
      </>
    );
  }
  const shares = costShares(rows, !rows.some((row) => row.partial));

  return (
    <>
      {shares ? (
        <div aria-hidden="true" className="bq-cost-bar">
          {rows.map((row, index) => (
            <span
              className="bq-cost-seg"
              key={row.key}
              style={{
                width: `${shares.widths[index]}%`,
                background: getActivityPhaseDisplay(row.key).color,
              }}
            />
          ))}
        </div>
      ) : null}
      <div className="bq-costbd-rows">
        {rows.map((row, index) => (
          <div className="bq-costbd-row" key={row.key}>
            <span
              className="bq-cost-sw"
              style={{ background: getActivityPhaseDisplay(row.key).color }}
            />
            <span className="bq-costbd-name">{row.label}</span>
            <span className="bq-costbd-val font-mono">
              {formatDuration(row.durationMs)} · {formatCost(row.costUsd)}
              {row.partial ? "*" : ""}
              {shares ? ` · ${shares.percents[index]}%` : ""}
            </span>
          </div>
        ))}
      </div>
      <PartialCostLegend disclosures={partialDisclosures(rows, total)} />
    </>
  );
}

function honestPhaseRows(
  detail: BranchPageDetail,
  phaseCosts: Record<VisiblePhase, BranchMetricResult<number>>
): CostRow[] | null {
  const durations = new Map(
    (detail.phaseAttribution?.rollups ?? []).map((rollup) => [
      rollup.phase,
      rollup.durationMs,
    ])
  );
  const rows: CostRow[] = [];
  for (const phase of VISIBLE_PHASES) {
    const value = displayableBranchMetricValue(phaseCosts[phase]);
    if (!value) {
      return null;
    }
    const durationMs = durations.get(phase) ?? 0;
    if (!isDisplayableBranchMetricNumber(durationMs)) {
      return null;
    }
    rows.push({
      costUsd: value.value,
      ...(value.disclosure ? { disclosure: value.disclosure } : {}),
      durationMs,
      key: phase,
      label: getActivityPhaseDisplay(phase).label,
      partial: value.partial,
    });
  }
  return rows;
}

function shippedPhaseRows(
  detail: BranchPageDetail,
  phaseCosts: Record<VisiblePhase, BranchMetricResult<number>>
): CostRow[] | null {
  const durations = new Map(
    (detail.phaseAttribution?.rollups ?? []).map((rollup) => [
      rollup.phase,
      rollup.durationMs,
    ])
  );
  const rows: CostRow[] = [];
  for (const phase of VISIBLE_PHASES) {
    const value = shippedClampedBranchMetricValue(phaseCosts[phase]);
    if (!value) {
      return null;
    }
    rows.push({
      costUsd: value.value,
      ...(value.disclosure ? { disclosure: value.disclosure } : {}),
      durationMs: durations.get(phase) ?? 0,
      key: phase,
      label: getActivityPhaseDisplay(phase).label,
      partial: value.partial,
    });
  }
  return rows;
}

function costShares(
  rows: readonly CostRow[],
  rowsAccountForTotal: boolean
): { percents: number[]; widths: number[] } | null {
  const columnTotalUsd = rows.reduce((sum, row) => sum + row.costUsd, 0);
  if (!(rowsAccountForTotal && columnTotalUsd > 0)) {
    return null;
  }
  return {
    percents: largestRemainderPercents(
      rows.map((row) => row.costUsd),
      columnTotalUsd
    ),
    widths: rows.map((row) => (row.costUsd / columnTotalUsd) * 100),
  };
}

export const BRANCH_COST_BREAKDOWN_EVIDENCE_UNAVAILABLE =
  "Build, Review, and Rework cost evidence is unavailable.";

export const BRANCH_COST_BREAKDOWN_NO_PRICED_COST =
  "No priced cost recorded yet.";

function isPricedBranchCost(
  total: DisplayableBranchMetricValue | null
): boolean {
  return total !== null && total.value > 0;
}

function costHeaderLabel(total: DisplayableBranchMetricValue | null): string {
  if (total === null) {
    return "—";
  }
  const marker = total.partial ? "*" : "";
  return isPricedBranchCost(total)
    ? `${formatCost(total.value)}${marker}`
    : `—${marker}`;
}

function partialDisclosures(
  rows: readonly CostRow[],
  total: DisplayableBranchMetricValue | null
): string[] {
  const seen = new Set<string>();
  for (const source of [...rows, total]) {
    if (source?.partial && source.disclosure) {
      seen.add(source.disclosure);
    }
  }
  return [...seen];
}

function PartialCostLegend({ disclosures }: { disclosures: string[] }) {
  return disclosures.map((disclosure) => (
    <p className="bq-costbd-foot" key={disclosure}>
      {disclosure}
    </p>
  ));
}

function splitlessAttributedTotal(
  detail: BranchPageDetail,
  rows: CostRow[] | null
): DisplayableBranchMetricValue | null {
  const attributed = resolveAttributedBranchCost(detail);
  if (
    rows !== null ||
    !isDisplayableBranchMetricNumber(attributed) ||
    attributed <= 0
  ) {
    return null;
  }
  return { partial: false, value: attributed };
}

export const BRANCH_COST_BREAKDOWN_TITLE = "Cost breakdown";
