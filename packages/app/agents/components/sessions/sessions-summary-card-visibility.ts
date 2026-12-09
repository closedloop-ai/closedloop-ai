import {
  LOC_METRIC_DEFINITION,
  LocMetricDefinitionId,
} from "@repo/api/src/types/loc-metric-definitions";
import { TOTAL_ESTIMATED_COST_LABEL } from "@repo/api/src/types/total-estimated-cost-copy";
import { TOTAL_TOKENS_LABEL } from "@repo/api/src/types/total-tokens-copy";
import { ESTIMATED_SESSION_COST_LABEL } from "@repo/app/shared/lib/session-cost-labels";
import type { TableToggleOption } from "@repo/design-system/components/ui/table-toolbar-model";
import {
  PRS_SHIPPED_METRIC_CARD_LABEL,
  SESSIONS_METRIC_CARD_LABEL,
  TOTAL_TOKENS_METRIC_CARD_LABEL,
} from "./sessions-summary-card-labels";

export const SessionsSummaryCardId = {
  Sessions: "sessions",
  Tokens: "tokens",
  Cost: "cost",
  EstimatedSessionCost: "estimated-session-cost",
  PrsShipped: "prs-shipped",
  LocPerDollar: "loc-per-dollar",
} as const;
export type SessionsSummaryCardId =
  (typeof SessionsSummaryCardId)[keyof typeof SessionsSummaryCardId];

export const SESSIONS_SUMMARY_CARD_IDS: readonly SessionsSummaryCardId[] = [
  SessionsSummaryCardId.Sessions,
  SessionsSummaryCardId.Tokens,
  SessionsSummaryCardId.Cost,
  SessionsSummaryCardId.EstimatedSessionCost,
  SessionsSummaryCardId.PrsShipped,
  SessionsSummaryCardId.LocPerDollar,
];

export const SESSIONS_SUMMARY_CARD_LABELS: Record<
  SessionsSummaryCardId,
  string
> = {
  [SessionsSummaryCardId.Sessions]: SESSIONS_METRIC_CARD_LABEL,
  [SessionsSummaryCardId.Tokens]: TOTAL_TOKENS_METRIC_CARD_LABEL,
  [SessionsSummaryCardId.Cost]: TOTAL_ESTIMATED_COST_LABEL,
  [SessionsSummaryCardId.EstimatedSessionCost]: ESTIMATED_SESSION_COST_LABEL,
  [SessionsSummaryCardId.PrsShipped]: PRS_SHIPPED_METRIC_CARD_LABEL,
  [SessionsSummaryCardId.LocPerDollar]:
    LOC_METRIC_DEFINITION[LocMetricDefinitionId.SessionMergedLoc].label,
};

export function sessionsSummaryCardOptions(
  labels: Readonly<
    Record<SessionsSummaryCardId, string>
  > = SESSIONS_SUMMARY_CARD_LABELS
): TableToggleOption[] {
  return SESSIONS_SUMMARY_CARD_IDS.map((id) => ({
    key: id,
    label: labels[id],
  }));
}

export function isSummaryCardVisible(
  id: SessionsSummaryCardId,
  hiddenCardIds: ReadonlySet<string> | undefined
): boolean {
  return !hiddenCardIds?.has(id);
}

export function resolveVisibleHiddenCardIds(
  menuEnabled: boolean,
  hiddenCardIds: ReadonlySet<string>
): ReadonlySet<string> | undefined {
  return menuEnabled ? hiddenCardIds : undefined;
}

export const SESSIONS_DELIVERY_SUMMARY_CARD_IDS: readonly SessionsSummaryCardId[] =
  [SessionsSummaryCardId.PrsShipped, SessionsSummaryCardId.LocPerDollar];

export function hasVisibleDeliveryCard(
  hiddenCardIds: ReadonlySet<string> | undefined
): boolean {
  return SESSIONS_DELIVERY_SUMMARY_CARD_IDS.some((id) =>
    isSummaryCardVisible(id, hiddenCardIds)
  );
}

export function areAllSummaryCardsHidden(
  hiddenCardIds: ReadonlySet<string> | undefined
): boolean {
  return (
    SESSIONS_SUMMARY_CARD_IDS.length > 0 &&
    SESSIONS_SUMMARY_CARD_IDS.every((id) => hiddenCardIds?.has(id))
  );
}

export function resolveHiddenSummaryCardIds(
  viewHiddenCardIds: ReadonlySet<string> | undefined,
  hostHiddenCardIds: ReadonlySet<string> | undefined
): ReadonlySet<string> {
  return viewHiddenCardIds ?? hostHiddenCardIds ?? EMPTY_HIDDEN_CARD_IDS;
}

const EMPTY_HIDDEN_CARD_IDS: ReadonlySet<string> = new Set();

export const ONE_LABEL_PER_METRIC_SESSIONS_SUMMARY_CARD_LABELS: Record<
  SessionsSummaryCardId,
  string
> = {
  ...SESSIONS_SUMMARY_CARD_LABELS,
  [SessionsSummaryCardId.Tokens]: TOTAL_TOKENS_LABEL,
  [SessionsSummaryCardId.LocPerDollar]:
    LOC_METRIC_DEFINITION[LocMetricDefinitionId.SessionMergedLoc]
      .canonicalLabel,
};
