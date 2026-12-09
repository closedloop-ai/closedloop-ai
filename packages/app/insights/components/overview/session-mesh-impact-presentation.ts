import {
  SessionMeshImpactCoverage,
  SessionMeshImpactMethod,
  SessionMeshImpactMetric,
  type SessionMeshImpactSummary,
} from "@repo/api/src/types/session-mesh-impact";
import { METRIC_CARD_NO_DATA_LABEL } from "@repo/design-system/components/ui/primitives/metric-card";
import { formatNumber } from "../../lib/format";

export function meshImpactMetrics(data: SessionMeshImpactSummary | undefined) {
  const metrics = data?.metrics;
  return [
    {
      key: SessionMeshImpactMetric.Messages,
      label: "Total messages",
      value: formatMeshImpactValue(metrics?.messages.value),
      detail: "Distinct published messages",
    },
    {
      key: SessionMeshImpactMetric.Collisions,
      label: "Collisions detected",
      value: formatMeshImpactValue(metrics?.collisions.value),
      detail: "Overlapping recipient deliveries",
    },
    {
      key: SessionMeshImpactMetric.EstimatedAvoidedTokens,
      label: "Estimated saved work",
      value: formatMeshImpactValue(
        metrics?.estimatedAvoidedTokens.value,
        "tokens"
      ),
      detail: `${formatMeshImpactValue(metrics?.avoidedWorkIncidents.value)} confirmed interventions`,
    },
    {
      key: SessionMeshImpactMetric.ReportedConflictsResolved,
      label: "Reported resolutions",
      value: formatMeshImpactValue(metrics?.reportedConflictsResolved.value),
      detail: "Conflict-resolution feedback",
    },
    {
      key: SessionMeshImpactMetric.TargetConflictEpisodes,
      label: "Target conflicts",
      value: formatMeshImpactValue(metrics?.targetConflictEpisodes.value),
      detail:
        "Observed clean-to-conflicting transitions, a sampled lower bound",
    },
    {
      key: SessionMeshImpactMetric.EstimatedConflictsPrevented,
      label: "Estimated conflicts saved",
      value: formatMeshImpactValue(metrics?.estimatedConflictsPrevented.value),
      detail: "Estimated prevented conflicts",
    },
    {
      key: SessionMeshImpactMetric.EstimatedTimeSavedMinutes,
      label: "Estimated time saved",
      value: formatMeshImpactValue(
        metrics?.estimatedTimeSavedMinutes.value,
        "min"
      ),
      detail: "Explicitly attributed estimate",
    },
    {
      key: SessionMeshImpactMetric.EstimatedAvoidedCostUsd,
      label: "Estimated cost saved",
      value: formatMeshImpactCost(metrics?.estimatedAvoidedCostUsd.value),
      detail: "Estimated duplicate model cost",
    },
  ];
}

export function meshImpactMethodDescription(
  method: string | undefined
): string {
  switch (method) {
    case SessionMeshImpactMethod.ObservedEvents:
      return "Observed events in the selected UTC interval.";
    case SessionMeshImpactMethod.SampledProviderEpisodeStarts:
      return "Observed clean-to-conflicting transitions from sampled provider observations; first-seen conflicts and gaps have unknown onset. This is a lower bound, not a complete history.";
    case SessionMeshImpactMethod.StopDeliveryProvenAllocation:
      return "Only proven shared-work usage from A's actual stop up to B's delivery; unrelated usage and estimated allocation pools are excluded.";
    case SessionMeshImpactMethod.RecipientAttributedTime:
      return "Distinct recipient-attributed time estimates, not measured calendar lead time.";
    default:
      return "Not measured yet";
  }
}

export function meshImpactCoverageDescription(
  coverage: SessionMeshImpactSummary["metrics"]["messages"]["coverage"]
): string {
  switch (coverage) {
    case SessionMeshImpactCoverage.Complete:
      return "Complete";
    case SessionMeshImpactCoverage.Partial:
      return "Partial";
    case SessionMeshImpactCoverage.Sampled:
      return "Sampled";
    case SessionMeshImpactCoverage.Unavailable:
      return "Session Mesh insights unavailable";
    default:
      return "Not measured yet";
  }
}

function formatMeshImpactValue(
  amount: number | null | undefined,
  unit?: string
) {
  if (amount === null || amount === undefined) {
    return METRIC_CARD_NO_DATA_LABEL;
  }
  return unit ? `${formatNumber(amount)} ${unit}` : formatNumber(amount);
}

function formatMeshImpactCost(amount: number | null | undefined) {
  return amount === null || amount === undefined
    ? METRIC_CARD_NO_DATA_LABEL
    : `$${amount.toFixed(2)}`;
}
