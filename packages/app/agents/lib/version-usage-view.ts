import type {
  AgentComponentKind,
  ComponentVersion,
} from "@repo/api/src/types/agent-component";
import { isLocPerDollarVerifiableKind } from "@repo/api/src/types/agent-component";
import type {
  AgentComponentUsageAttribution,
  AgentComponentVersionUsage,
} from "@repo/api/src/types/agent-component-version-usage";
import {
  MergedPrsCoverage,
  resolveMergedPrsCoverage,
} from "@repo/api/src/types/analytics";
import {
  LOC_METRIC_DEFINITION,
  LocMetricDefinitionId,
} from "@repo/api/src/types/loc-metric-definitions";
import { TOTAL_ESTIMATED_COST_LABEL } from "@repo/api/src/types/total-estimated-cost-copy";
import { TOTAL_TOKENS_LABEL } from "@repo/api/src/types/total-tokens-copy";
import {
  formatCostPreciseOrDash,
  formatCountOrDash,
  formatLocPerDollar,
  formatTokenCountOrDash,
} from "@repo/app/shared/lib/format-utils";
import { MetricPolarity } from "@repo/design-system/components/ui/primitives/metric-polarity";
import { SESSION_LEVEL_ATTRIBUTION_CAVEAT } from "./session-level-attribution-copy";
import { coerceHash, versionLabelForHash } from "./version-label";

export const VersionUsageMetricUnit = {
  Count: "count",
  LocPerDollar: "loc_per_dollar",
  Tokens: "tokens",
  Usd: "usd",
} as const;
export type VersionUsageMetricUnit =
  (typeof VersionUsageMetricUnit)[keyof typeof VersionUsageMetricUnit];

export type VersionUsageMetric = {
  key: string;
  label: string;
  value: string;
  measured: boolean;
  raw: number | null;
  bounded: boolean;
  unit: VersionUsageMetricUnit;
  polarity: MetricPolarity;
};

export function versionUsageMetrics(
  kind: AgentComponentKind,
  entry: AgentComponentVersionUsage | undefined
): readonly VersionUsageMetric[] {
  const rows: VersionUsageMetric[] = [];
  if (isLocPerDollarVerifiableKind(kind)) {
    rows.push({
      key: "loc-per-dollar",
      label:
        LOC_METRIC_DEFINITION[LocMetricDefinitionId.ComponentLinesChanged]
          .label,
      value: formatLocPerDollar(entry?.locPerDollar),
      measured: isMeasured(entry?.locPerDollar),
      raw: rawFigure(entry?.locPerDollar),
      bounded:
        resolveMergedPrsCoverage(entry?.mergedPrsTruncated) ===
        MergedPrsCoverage.Capped,
      unit: VersionUsageMetricUnit.LocPerDollar,
      polarity: MetricPolarity.HigherIsBetter,
    });
  }
  rows.push(
    {
      key: "invocations",
      label: "Invocations",
      value: countWithFloor(entry?.invocations, entry?.truncated === true),
      measured: isMeasured(entry?.invocations),
      raw: rawFigure(entry?.invocations),
      bounded: entry?.truncated === true,
      unit: VersionUsageMetricUnit.Count,
      polarity: MetricPolarity.Neutral,
    },
    {
      key: "sessions",
      label: "Sessions",
      value: countWithFloor(entry?.sessions, entry?.truncated === true),
      measured: isMeasured(entry?.sessions),
      raw: rawFigure(entry?.sessions),
      bounded: entry?.truncated === true,
      unit: VersionUsageMetricUnit.Count,
      polarity: MetricPolarity.Neutral,
    },
    {
      key: "merged-prs",
      label: "Merged PRs",
      value: countWithFloor(
        entry?.mergedPrs,
        resolveMergedPrsCoverage(entry?.mergedPrsTruncated) ===
          MergedPrsCoverage.Capped
      ),
      measured: isMeasured(entry?.mergedPrs),
      raw: rawFigure(entry?.mergedPrs),
      bounded:
        resolveMergedPrsCoverage(entry?.mergedPrsTruncated) ===
        MergedPrsCoverage.Capped,
      unit: VersionUsageMetricUnit.Count,
      polarity: MetricPolarity.Neutral,
    },
    {
      key: "total-tokens",
      label: TOTAL_TOKENS_LABEL,
      value: spendWithFloor(
        formatTokenCountOrDash(entry?.totalTokens),
        entry?.totalTokens,
        entry?.totalTokensPartial === true
      ),
      measured: isMeasured(entry?.totalTokens),
      raw: rawFigure(entry?.totalTokens),
      bounded: entry?.totalTokensPartial === true,
      unit: VersionUsageMetricUnit.Tokens,
      polarity: MetricPolarity.Neutral,
    },
    {
      key: "estimated-cost",
      label: TOTAL_ESTIMATED_COST_LABEL,
      value: spendWithFloor(
        formatCostPreciseOrDash(entry?.estimatedCostUsd),
        entry?.estimatedCostUsd,
        entry?.estimatedCostPartial === true
      ),
      measured: isMeasured(entry?.estimatedCostUsd),
      raw: rawFigure(entry?.estimatedCostUsd),
      bounded: entry?.estimatedCostPartial === true,
      unit: VersionUsageMetricUnit.Usd,
      polarity: MetricPolarity.Neutral,
    }
  );
  return rows;
}

function countWithFloor(
  value: number | null | undefined,
  bounded: boolean
): string {
  return spendWithFloor(formatCountOrDash(value), value, bounded);
}

function spendWithFloor(
  formatted: string,
  value: number | null | undefined,
  bounded: boolean
): string {
  if (bounded && isMeasured(value)) {
    return `${formatted}+`;
  }
  return formatted;
}

export function unversionedDisclosure(
  attribution: AgentComponentUsageAttribution | undefined
): string | null {
  const invocations = attribution?.unversioned.invocations;
  const sessions = attribution?.unversioned.sessions;
  if (!(isMeasured(invocations) || isMeasured(sessions))) {
    return null;
  }
  const bounded = attribution?.truncated === true;
  const lead = unversionedLead(invocations, sessions, bounded);
  const versioned = attribution?.versioned.invocations;
  if (!isMeasured(versioned)) {
    return bounded ? `${lead} ${SAMPLED_PARTITION_CAVEAT}` : lead;
  }
  const versionedClause = `${countWithFloor(versioned, bounded)} named a version, which the revisions here may not account for in full.`;
  if (bounded) {
    return `${lead} A further ${versionedClause} ${SAMPLED_PARTITION_CAVEAT}`;
  }
  return `${lead} The remaining ${versionedClause}`;
}

export const SAMPLED_PARTITION_CAVEAT =
  "This split was read from a sample of this component's usage rows, so the two figures here do not add up to the totals above.";

function unversionedLead(
  invocations: number | null | undefined,
  sessions: number | null | undefined,
  bounded: boolean
): string {
  const tail =
    "They belong to this component and to no revision, so they are in the totals above and in none of the figures here.";
  if (!isMeasured(invocations)) {
    return `Some of this component's usage was recorded across ${countWithFloor(sessions, bounded)} sessions that name no version at all, and how many invocations that covers could not be computed.`;
  }
  const lead = `${countWithFloor(invocations, bounded)} of this component's invocations recorded no version at all`;
  if (!isMeasured(sessions)) {
    return `${lead}. ${tail}`;
  }
  return `${lead}, seen across ${countWithFloor(sessions, bounded)} sessions. Those invocations ${tail.slice("They ".length)}`;
}

export const SAMPLED_LOC_PER_DOLLAR_CAVEAT =
  "This revision's LOC / $ was computed from a sample of its sessions, so read it as directional rather than exact.";

export function sampledLocPerDollarCaveat(
  kind: AgentComponentKind,
  entry: AgentComponentVersionUsage | undefined
): string | null {
  if (
    !(isLocPerDollarVerifiableKind(kind) && isMeasured(entry?.locPerDollar))
  ) {
    return null;
  }
  if (
    resolveMergedPrsCoverage(entry?.mergedPrsTruncated) !==
    MergedPrsCoverage.Capped
  ) {
    return null;
  }
  return SAMPLED_LOC_PER_DOLLAR_CAVEAT;
}

export function sessionLevelAttributionCaveat(
  kind: AgentComponentKind,
  entry: AgentComponentVersionUsage | undefined
): string | null {
  if (isLocPerDollarVerifiableKind(kind)) {
    return null;
  }
  if (
    !(isMeasured(entry?.totalTokens) || isMeasured(entry?.estimatedCostUsd))
  ) {
    return null;
  }
  return SESSION_LEVEL_ATTRIBUTION_CAVEAT;
}

export const UNVERSIONED_UNAVAILABLE_COPY =
  "We couldn't work out how much of this component's usage recorded no version, so the figures here may cover less than they look like they do.";

export const VERSION_USAGE_ERROR_COPY =
  "Couldn't load this version's usage. Refresh to try again.";

export function selectableVersions(
  versions: readonly ComponentVersion[]
): readonly ComponentVersion[] {
  return versions.filter((version) => coerceHash(version.hash).length > 0);
}

export function versionSelectLabel(
  version: ComponentVersion,
  versions: readonly ComponentVersion[]
): string {
  const label = versionLabelForHash(version.hash, versions) ?? "Revision";
  return `${label} · #${coerceHash(version.hash).slice(0, 7)}`;
}

function isMeasured(value: number | null | undefined): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function rawFigure(value: number | null | undefined): number | null {
  return isMeasured(value) ? value : null;
}
