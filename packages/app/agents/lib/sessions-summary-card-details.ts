import { MATCHING_TOTAL_CAPTION } from "@repo/app/shared/lib/matching-total";
import { SessionsSummaryCardId } from "../components/sessions/sessions-summary-card-visibility";

export const TOKENS_CARD_DETAIL = "input + output + cache";
export const PRS_SHIPPED_CARD_DETAIL = "merged in range";
export const LOC_PER_DOLLAR_CARD_DETAIL = "across sessions in range";

/**
 * The caption each card settles on in its usual state; Cost carries none, and
 * neither does Estimated session cost outside a partial read.
 */
export const SESSIONS_SUMMARY_CARD_SETTLED_DETAIL: Readonly<
  Record<SessionsSummaryCardId, string | undefined>
> = {
  [SessionsSummaryCardId.Sessions]: MATCHING_TOTAL_CAPTION,
  [SessionsSummaryCardId.Tokens]: TOKENS_CARD_DETAIL,
  [SessionsSummaryCardId.Cost]: undefined,
  [SessionsSummaryCardId.EstimatedSessionCost]: undefined,
  [SessionsSummaryCardId.PrsShipped]: PRS_SHIPPED_CARD_DETAIL,
  [SessionsSummaryCardId.LocPerDollar]: LOC_PER_DOLLAR_CARD_DETAIL,
};
