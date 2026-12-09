"use client";

import type { SessionsSummaryCardId } from "./sessions-summary-card-visibility";
import { ONE_LABEL_PER_METRIC_SESSIONS_SUMMARY_CARD_LABELS } from "./sessions-summary-card-visibility";

export function useSessionsSummaryCardLabels(): Readonly<
  Record<SessionsSummaryCardId, string>
> {
  return ONE_LABEL_PER_METRIC_SESSIONS_SUMMARY_CARD_LABELS;
}
