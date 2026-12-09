"use client";

import { TOTAL_ESTIMATED_COST_ALIAS_LABEL } from "@repo/api/src/types/total-estimated-cost-copy";
import { SummaryMetricsLoadingRow } from "@repo/app/shared/components/summary-metrics-loading-row";
import { SESSIONS_SUMMARY_CARD_SETTLED_DETAIL } from "../../lib/sessions-summary-card-details";
import {
  isSummaryCardVisible,
  SESSIONS_SUMMARY_CARD_IDS,
  SessionsSummaryCardId,
} from "./sessions-summary-card-visibility";
import { SUMMARY_COMPARISON_SHELL_SHIMMER } from "./sessions-summary-delta-slots";
import { useSessionsSummaryCardLabels } from "./use-sessions-summary-card-labels";

export function SessionsSummaryCardsLoading({
  className,
  cardClassName,
  loadingDetail,
  locPerDollarLabel,
  reservesDeltaSlot,
  wrapBelow = false,
  hiddenCardIds,
}: {
  className?: string;
  cardClassName: string;
  loadingDetail: string;
  locPerDollarLabel: string;
  reservesDeltaSlot: boolean;
  wrapBelow?: boolean;
  hiddenCardIds?: ReadonlySet<string>;
}) {
  const summaryCardLabels = useSessionsSummaryCardLabels();
  return (
    <SummaryMetricsLoadingRow
      cardClassName={cardClassName}
      cards={SESSIONS_SUMMARY_CARD_IDS.filter((id) =>
        isSummaryCardVisible(id, hiddenCardIds)
      ).map((id) => {
        const label = resolveLoadingCardLabel(
          id,
          locPerDollarLabel,
          summaryCardLabels
        );
        return {
          key: label,
          label,
          reserveDetail: SESSIONS_SUMMARY_CARD_SETTLED_DETAIL[id],
        };
      })}
      className={className}
      deltaPlaceholder={
        reservesDeltaSlot ? SUMMARY_COMPARISON_SHELL_SHIMMER : null
      }
      loadingDetail={loadingDetail}
      wrapBelow={wrapBelow}
    />
  );
}

function resolveLoadingCardLabel(
  id: SessionsSummaryCardId,
  locPerDollarLabel: string,
  summaryCardLabels: Readonly<Record<SessionsSummaryCardId, string>>
): string {
  if (id === SessionsSummaryCardId.LocPerDollar) {
    return locPerDollarLabel;
  }
  if (id === SessionsSummaryCardId.Cost) {
    return TOTAL_ESTIMATED_COST_ALIAS_LABEL;
  }
  return summaryCardLabels[id];
}
