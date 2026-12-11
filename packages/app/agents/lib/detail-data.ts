import type {
  AgentComponent,
  AgentComponentDetail,
} from "@repo/api/src/types/agent-component";
import {
  AgentComponentKind,
  isLocPerDollarVerifiableKind,
} from "@repo/api/src/types/agent-component";
import type { AgentSessionListItem } from "@repo/api/src/types/agent-session";
import {
  MergedPrsCoverage,
  resolveMergedPrsCoverage,
} from "@repo/api/src/types/analytics";
import {
  LOC_METRIC_DEFINITION,
  LocMetricDefinitionId,
} from "@repo/api/src/types/loc-metric-definitions";
import type { SessionTableRow } from "@repo/app/agents/lib/session-list-row";
import {
  agentSessionToSessionTableRow,
  resolveSessionRepoLabel,
  type SessionRowResolutionOptions,
} from "@repo/app/agents/lib/session-table-row";
import {
  formatCountOrDash,
  formatLocPerDollar,
  KPI_NO_VALUE,
} from "@repo/app/shared/lib/format-utils";
import {
  cappedCohortScanCaveat,
  UNDECLARED_COHORT_COVERAGE_CAVEAT,
} from "@repo/app/shared/lib/merged-prs-coverage-copy";
import { SESSION_LEVEL_ATTRIBUTION_CAVEAT } from "./session-level-attribution-copy";

const METRIC_DASH = KPI_NO_VALUE;

export type ComponentMetric = {
  key: string;
  label: string;
  value: string;
  info?: { what: string; how?: string };
};

export const componentMetrics = (
  detail: AgentComponentDetail
): readonly ComponentMetric[] => {
  const branches = detail.branchesTab;
  const linesShipped = sumOrNull(branches, (branch) => branch.additions);
  const totalCost = sumOrNull(branches, (branch) => branch.estimatedCostUsd);
  const avgPerSession =
    detail.invocations != null && detail.sessions != null && detail.sessions > 0
      ? Math.round(detail.invocations / detail.sessions)
      : null;

  const numOrDash = formatCountOrDash;

  const locPerDollarCard: ComponentMetric = {
    key: "loc-per-dollar",
    label:
      LOC_METRIC_DEFINITION[LocMetricDefinitionId.ComponentLinesChanged].label,
    value: formatLocPerDollar(detail.locPerDollar),
    info: {
      what: "Lines changed per dollar across sessions that used it. Higher is better.",
      how: SESSION_LEVEL_ATTRIBUTION_CAVEAT,
    },
  };
  const invocationsCard: ComponentMetric = {
    key: "invocations",
    label: "Invocations",
    value: numOrDash(detail.invocations),
    info: { what: "Total calls attributed to this component in range." },
  };
  const sessionsCard: ComponentMetric = {
    key: "sessions",
    label: "Sessions",
    value: numOrDash(detail.sessions),
  };
  const mergedCountKnown =
    typeof detail.mergedPrs === "number" && Number.isFinite(detail.mergedPrs);
  const mergedCoverage = resolveMergedPrsCoverage(detail.mergedPrsTruncated);
  const mergedTruncated =
    mergedCoverage === MergedPrsCoverage.Capped && mergedCountKnown;
  const mergedCoverageUnknown =
    mergedCoverage === MergedPrsCoverage.Unknown && mergedCountKnown;
  const mergedCard: ComponentMetric = {
    key: "merged",
    label: "Merged PRs",
    value: mergedTruncated
      ? `${numOrDash(detail.mergedPrs)}+`
      : numOrDash(detail.mergedPrs),
    info: mergedPopulationInfo({
      coverageUnknown: mergedCoverageUnknown,
      truncated: mergedTruncated,
    }),
  };

  const leadingCards: ComponentMetric[] = isLocPerDollarVerifiableKind(
    detail.kind
  )
    ? [locPerDollarCard, invocationsCard, sessionsCard, mergedCard]
    : [invocationsCard, sessionsCard, mergedCard];

  if (detail.kind === AgentComponentKind.Subagent) {
    const trailingCards: ComponentMetric[] = [];
    if (linesShipped !== null) {
      trailingCards.push({
        key: "lines",
        label: "Lines shipped",
        value: numOrDash(linesShipped),
      });
    }
    if (totalCost !== null) {
      trailingCards.push({
        key: "cost",
        label: "Total cost",
        value: `$${totalCost.toFixed(2)}`,
      });
    }
    return [...leadingCards, ...trailingCards];
  }

  return [
    ...leadingCards,
    {
      key: "avg",
      label: "Avg / session",
      value: avgPerSession === null ? METRIC_DASH : String(avgPerSession),
    },
  ];
};

export const detailFor = (
  id: string,
  components: readonly AgentComponentDetail[]
): AgentComponentDetail | undefined =>
  components.find((component) => component.id === id);

export const sessionsFor = (
  _component: AgentComponent,
  sessions: readonly AgentSessionListItem[],
  rowOptions: SessionRowResolutionOptions = {}
): SessionTableRow[] =>
  sessions.map((session) =>
    agentSessionToSessionTableRow(
      session,
      resolveSessionRepoLabel(session),
      rowOptions
    )
  );

function sumOrNull<T>(
  rows: readonly T[],
  select: (row: T) => number | null | undefined
): number | null {
  let total: number | null = null;
  for (const row of rows) {
    const value = select(row);
    if (typeof value === "number" && Number.isFinite(value)) {
      total = (total ?? 0) + value;
    }
  }
  return total;
}

function mergedPopulationInfo({
  coverageUnknown,
  truncated,
}: {
  coverageUnknown: boolean;
  truncated: boolean;
}): NonNullable<ComponentMetric["info"]> {
  if (truncated) {
    return {
      what: "At least this many distinct merged PRs across the sessions that used this component.",
      how: `${cappedCohortScanCaveat("component")} ${COUNTED_OVER_SESSIONS_NOT_BRANCHES}`,
    };
  }
  if (coverageUnknown) {
    return {
      what: "Distinct merged PRs across the sessions that used this component.",
      how: `${UNDECLARED_COHORT_COVERAGE_CAVEAT} ${COUNTED_OVER_SESSIONS_NOT_BRANCHES}`,
    };
  }
  return {
    what: "Distinct merged PRs across every session that used this component.",
    how: "Counted server-side over the full session cohort, not over the branch rows listed below.",
  };
}

const COUNTED_OVER_SESSIONS_NOT_BRANCHES =
  "This count covers the session cohort, not the branch rows listed below.";
