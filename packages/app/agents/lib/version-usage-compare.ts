import { formatDeltaPct, pctDelta } from "@closedloop-ai/loops-api/insights";
import type {
  AgentComponentKind,
  ComponentVersion,
} from "@repo/api/src/types/agent-component";
import type { AgentComponentVersionUsage } from "@repo/api/src/types/agent-component-version-usage";
import {
  formatCostPreciseOrDash,
  formatCountOrDash,
  formatLocPerDollar,
  formatTokenCountOrDash,
} from "@repo/app/shared/lib/format-utils";
import {
  DELTA_SENTIMENT_CAPTION,
  type DeltaSentiment,
  deltaSentiment,
} from "@repo/design-system/components/ui/primitives/metric-polarity";
import { coerceHash } from "./version-label";
import {
  type VersionUsageMetric,
  VersionUsageMetricUnit,
  versionUsageMetrics,
} from "./version-usage-view";

export const VersionCompareDeltaState = {
  Computed: "computed",
  Approximate: "approximate",
  Incomparable: "incomparable",
} as const;
export type VersionCompareDeltaState =
  (typeof VersionCompareDeltaState)[keyof typeof VersionCompareDeltaState];

export const VersionCompareDirection = {
  Up: "up",
  Down: "down",
  Unchanged: "unchanged",
} as const;
export type VersionCompareDirection =
  (typeof VersionCompareDirection)[keyof typeof VersionCompareDirection];

export const VERSION_COMPARE_DIRECTION_WORD: Record<
  VersionCompareDirection,
  string
> = {
  [VersionCompareDirection.Up]: "up",
  [VersionCompareDirection.Down]: "down",
  [VersionCompareDirection.Unchanged]: "unchanged",
};

export const VERSION_COMPARE_NO_CHANGE_LABEL = "No change";

export const VERSION_COMPARE_BOUNDED_CAVEAT =
  "At least one figure behind this change was read from a bounded sample, so the change is approximate rather than exact.";

export type VersionCompareDelta =
  | {
      state:
        | typeof VersionCompareDeltaState.Computed
        | typeof VersionCompareDeltaState.Approximate;
      change: number;
      direction: VersionCompareDirection;
      magnitude: string;
      percent: string | null;
      sentiment: DeltaSentiment;
      verdict: string | null;
      disclosure: string | null;
    }
  | {
      state: typeof VersionCompareDeltaState.Incomparable;
      reason: string;
    };

export type VersionCompareRow = {
  key: string;
  label: string;
  baseline: VersionCompareCell;
  candidate: VersionCompareCell;
  delta: VersionCompareDelta;
};

export type VersionCompareCell = {
  value: string;
  measured: boolean;
};

export function versionCompareRows(
  kind: AgentComponentKind,
  baselineEntry: AgentComponentVersionUsage | undefined,
  candidateEntry: AgentComponentVersionUsage | undefined
): readonly VersionCompareRow[] {
  const baselineRows = versionUsageMetrics(kind, baselineEntry);
  const candidateRows = versionUsageMetrics(kind, candidateEntry);
  const rows: VersionCompareRow[] = [];
  for (const [index, candidate] of candidateRows.entries()) {
    const baseline = baselineRows[index];
    rows.push({
      key: candidate.key,
      label: candidate.label,
      baseline: { value: baseline.value, measured: baseline.measured },
      candidate: { value: candidate.value, measured: candidate.measured },
      delta: compareDelta(baseline, candidate),
    });
  }
  return rows;
}

export function defaultCompareBaselineHash(
  options: readonly ComponentVersion[],
  selectedHash: string | null
): string | null {
  if (selectedHash === null) {
    return null;
  }
  const index = options.findIndex(
    (version) => coerceHash(version.hash) === selectedHash
  );
  if (index === -1) {
    return null;
  }
  const older = options[index + 1] ?? options[index - 1];
  const hash = coerceHash(older?.hash);
  return hash.length > 0 ? hash : null;
}

function compareDelta(
  baseline: VersionUsageMetric,
  candidate: VersionUsageMetric
): VersionCompareDelta {
  if (baseline.raw === null || candidate.raw === null) {
    return {
      state: VersionCompareDeltaState.Incomparable,
      reason: incomparableReason(baseline, candidate),
    };
  }
  const rawChange = candidate.raw - baseline.raw;
  const foldedFlat = rawChange !== 0 && baseline.value === candidate.value;
  const change = foldedFlat ? 0 : rawChange;
  const direction = directionOf(change);
  const bounded = baseline.bounded || candidate.bounded;
  const sentiment = deltaSentiment(change, candidate.polarity);
  return {
    state: bounded
      ? VersionCompareDeltaState.Approximate
      : VersionCompareDeltaState.Computed,
    change,
    direction,
    magnitude:
      direction === VersionCompareDirection.Unchanged
        ? VERSION_COMPARE_NO_CHANGE_LABEL
        : formatMagnitude(Math.abs(change), candidate.unit),
    percent: foldedFlat
      ? null
      : formatDeltaPct(pctDelta(candidate.raw, baseline.raw)),
    sentiment,
    verdict: DELTA_SENTIMENT_CAPTION[sentiment],
    disclosure: bounded ? VERSION_COMPARE_BOUNDED_CAVEAT : null,
  };
}

function incomparableReason(
  baseline: VersionUsageMetric,
  candidate: VersionUsageMetric
): string {
  const label = candidate.label;
  if (baseline.raw === null && candidate.raw === null) {
    return `Neither revision has a measured ${label}, so there is no change to state.`;
  }
  if (baseline.raw === null) {
    return `The other revision has no measured ${label}, so there is nothing to compare this one against.`;
  }
  return `This revision has no measured ${label}, so there is nothing to compare against the other one.`;
}

function directionOf(change: number): VersionCompareDirection {
  if (change > 0) {
    return VersionCompareDirection.Up;
  }
  if (change < 0) {
    return VersionCompareDirection.Down;
  }
  return VersionCompareDirection.Unchanged;
}

const MAGNITUDE_FORMATTER: Record<
  VersionUsageMetricUnit,
  (magnitude: number) => string
> = {
  [VersionUsageMetricUnit.Count]: formatCountOrDash,
  [VersionUsageMetricUnit.LocPerDollar]: formatLocPerDollar,
  [VersionUsageMetricUnit.Tokens]: formatTokenCountOrDash,
  [VersionUsageMetricUnit.Usd]: formatCostPreciseOrDash,
};

function formatMagnitude(
  magnitude: number,
  unit: VersionUsageMetricUnit
): string {
  return MAGNITUDE_FORMATTER[unit](magnitude);
}
