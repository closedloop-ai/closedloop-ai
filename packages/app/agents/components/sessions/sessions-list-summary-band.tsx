import type { AgentSessionUsageSummary } from "@repo/api/src/types/agent-session";
import { SUMMARY_CARD_SURFACE_BAND_PROPS } from "@repo/app/shared/components/summary-card-row";
import type { MatchingTotal } from "@repo/app/shared/lib/matching-total";
import type { ComponentProps, ReactNode } from "react";
import { SessionsSummaryCards } from "./sessions-summary-cards";

export type SessionsSummaryCardsPassthrough = Omit<
  ComponentProps<typeof SessionsSummaryCards>,
  | "cardClassName"
  | "className"
  | "hiddenCardIds"
  | "isLoading"
  | "matchingTotal"
  | "usage"
  | "wrapBelow"
>;

export function renderSummaryMetricBand({
  allHidden,
  hiddenSummaryCards,
  isLoading,
  matchingTotal,
  summaryCards,
  usage,
}: {
  allHidden: boolean;
  hiddenSummaryCards: ReadonlySet<string> | undefined;
  isLoading: boolean;
  matchingTotal: MatchingTotal;
  summaryCards: SessionsSummaryCardsPassthrough | undefined;
  usage: AgentSessionUsageSummary | undefined;
}): ReactNode {
  if (allHidden) {
    return;
  }
  return (
    <SessionsSummaryCards
      {...summaryCards}
      {...SUMMARY_CARD_SURFACE_BAND_PROPS}
      hiddenCardIds={hiddenSummaryCards}
      isLoading={isLoading}
      matchingTotal={matchingTotal}
      usage={usage}
    />
  );
}
