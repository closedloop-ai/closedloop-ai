"use client";

import type { DocumentsCosts } from "@repo/app/documents/hooks/use-documents-costs";
import {
  DOCUMENTS_SUMMARY_UNAVAILABLE_DETAILS,
  DocumentsSummaryUnavailableReason,
} from "@repo/app/documents/lib/documents-summary-cards";
import {
  formatCostPreciseOrDash,
  formatNumber,
} from "@repo/app/shared/lib/format-utils";
import {
  resolveSessionCost,
  SESSION_COST_PENDING,
  SESSION_COST_UNAVAILABLE,
  type SessionCost,
  sessionCostCardFields,
} from "@repo/app/shared/lib/session-cost";
import type { ArtifactBarMetric } from "./artifact-bar";

/**
 * The cost card's metric key (`DOCUMENTS_PROTOTYPE_METRICS`). The total's
 * key replaced `total-cost` when ISS-14621 added the per-artifact card, so a
 * stored metrics list can be widened through `ARTIFACT_LEGACY_METRIC_ALIASES`.
 */
export const ArtifactCostCardKey = {
  Total: "attributed-session-cost",
} as const;
export type ArtifactCostCardKey =
  (typeof ArtifactCostCardKey)[keyof typeof ArtifactCostCardKey];

export type ArtifactCostCard = Pick<
  ArtifactBarMetric,
  "detail" | "loading" | "muted" | "unitLabel" | "value"
>;

export const ArtifactCostReadPhase = {
  Loading: "loading",
  Failed: "failed",
  Settled: "settled",
} as const;
export type ArtifactCostReadPhase =
  (typeof ArtifactCostReadPhase)[keyof typeof ArtifactCostReadPhase];

export function artifactCostCards(
  phase: ArtifactCostReadPhase,
  costs: DocumentsCosts | undefined
): Record<ArtifactCostCardKey, ArtifactCostCard> {
  if (phase === ArtifactCostReadPhase.Loading) {
    const loading = { loading: true, value: formatCostPreciseOrDash(null) };
    return {
      [ArtifactCostCardKey.Total]: loading,
    };
  }
  if (phase === ArtifactCostReadPhase.Failed) {
    const failed = {
      detail:
        DOCUMENTS_SUMMARY_UNAVAILABLE_DETAILS[
          DocumentsSummaryUnavailableReason.ReadFailed
        ],
      muted: true,
      value: formatCostPreciseOrDash(null),
    };
    return {
      [ArtifactCostCardKey.Total]: failed,
    };
  }
  return {
    [ArtifactCostCardKey.Total]: artifactSessionCostCard(
      artifactSessionCost(phase, costs)
    ),
  };
}

/**
 * ISS-14615: the Attributed session cost card's amount, from the stored-share
 * census `POST /documents/costs` returns for the view's predicate. A failed
 * read is unavailable; the card's host adds its read-failed caption.
 */
export function artifactSessionCost(
  phase: ArtifactCostReadPhase,
  costs: DocumentsCosts | undefined
): SessionCost {
  if (phase === ArtifactCostReadPhase.Loading) {
    return SESSION_COST_PENDING;
  }
  if (phase === ArtifactCostReadPhase.Failed) {
    return SESSION_COST_UNAVAILABLE;
  }
  return resolveSessionCost({
    coverage: costs?.coverage
      ? {
          measuredCount: costs.coverage.measuredDocumentCount,
          populationCount: costs.coverage.documentCount,
        }
      : undefined,
    subtotalUsd: costs?.measuredSubsetTotalEstimatedCost,
    totalUsd: costs?.totalEstimatedCost,
  });
}

export function artifactCostWindowLine(
  lookbackDays: number | undefined
): string {
  return lookbackDays === undefined
    ? "Spend for documents from all sessions"
    : `Spend from sessions in the last ${formatNumber(lookbackDays)} days`;
}

export function artifactCostReadPhase({
  isUnsettled,
  readLoading,
  readError,
  costs,
}: {
  isUnsettled: boolean;
  readLoading: boolean;
  readError: boolean;
  costs: { data?: unknown; isLoading: boolean; isError: boolean };
}): ArtifactCostReadPhase {
  if (isUnsettled || readLoading) {
    return ArtifactCostReadPhase.Loading;
  }

  if (readError || (costs.isError && costs.data === undefined)) {
    return ArtifactCostReadPhase.Failed;
  }
  return costs.isLoading
    ? ArtifactCostReadPhase.Loading
    : ArtifactCostReadPhase.Settled;
}

/**
 * The shared session cost fields in the artifact strip's own no-data form: its
 * cards state an unavailable amount as the dash, not MetricCard's default.
 */
export function artifactSessionCostCard(cost: SessionCost) {
  const fields = sessionCostCardFields(cost);
  return { ...fields, value: fields.value ?? formatCostPreciseOrDash(null) };
}
