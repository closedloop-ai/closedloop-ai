import type { DocumentListSummary } from "@repo/api/src/types/document-list-summary";
import { formatNumber } from "@repo/app/shared/lib/format-utils";

export const DocumentsSummaryCardId = {
  Total: "total",
  ProducedBySessions: "produced-by-sessions",
  UpdatedInWindow: "updated-in-window",
  NeverEdited: "never-edited",
} as const;
export type DocumentsSummaryCardId =
  (typeof DocumentsSummaryCardId)[keyof typeof DocumentsSummaryCardId];

export const DOCUMENTS_SUMMARY_CARD_LABELS: Record<
  DocumentsSummaryCardId,
  string
> = {
  [DocumentsSummaryCardId.Total]: "Documents",
  [DocumentsSummaryCardId.ProducedBySessions]: "Produced by sessions",
  [DocumentsSummaryCardId.UpdatedInWindow]: "Updated this week",
  [DocumentsSummaryCardId.NeverEdited]: "Never edited",
};

export const DOCUMENTS_SUMMARY_CARD_IDS: readonly DocumentsSummaryCardId[] = [
  DocumentsSummaryCardId.Total,
  DocumentsSummaryCardId.ProducedBySessions,
  DocumentsSummaryCardId.UpdatedInWindow,
  DocumentsSummaryCardId.NeverEdited,
];

export type DocumentsSummaryCardInfo = { what: string; how: string };

export const DOCUMENTS_SUMMARY_CARD_INFO: Record<
  DocumentsSummaryCardId,
  DocumentsSummaryCardInfo
> = {
  [DocumentsSummaryCardId.Total]: {
    what: "Every document matching the filters in force.",
    how: "Counted on the server over the same query the list below is drawn from, so it does not stop at the page on screen.",
  },
  [DocumentsSummaryCardId.ProducedBySessions]: {
    what: "Documents an agent session produced.",
    how: "Counts a recorded production link from a session in this organization. A session that only read or mentioned a document is not counted.",
  },
  [DocumentsSummaryCardId.UpdatedInWindow]: {
    what: "Documents changed recently.",
    how: "Counts documents whose last update falls inside the window named below the number.",
  },
  [DocumentsSummaryCardId.NeverEdited]: {
    what: "Documents created but never written.",
    how: "Counts documents still on the version their creation wrote — no later version has been saved.",
  },
};

export type DocumentsSummaryCard = {
  id: DocumentsSummaryCardId;
  label: string;
  info: DocumentsSummaryCardInfo;
  value: number | null;
  detail: string;
};

export function buildDocumentsSummaryCards(
  summary: DocumentListSummary
): readonly DocumentsSummaryCard[] {
  const denominator = documentsSummaryDenominatorDetail(summary.total);
  const values: Record<DocumentsSummaryCardId, number> = {
    [DocumentsSummaryCardId.Total]: summary.total,
    [DocumentsSummaryCardId.ProducedBySessions]:
      summary.producedByAgentSessions,
    [DocumentsSummaryCardId.UpdatedInWindow]: summary.updatedInWindow,
    [DocumentsSummaryCardId.NeverEdited]: summary.neverEdited,
  };
  const details: Record<DocumentsSummaryCardId, string> = {
    [DocumentsSummaryCardId.Total]: DOCUMENTS_SUMMARY_TOTAL_DETAIL,
    [DocumentsSummaryCardId.ProducedBySessions]: denominator,
    [DocumentsSummaryCardId.UpdatedInWindow]: documentsSummaryWindowDetail(
      summary.windowDays
    ),
    [DocumentsSummaryCardId.NeverEdited]: denominator,
  };
  return DOCUMENTS_SUMMARY_CARD_IDS.map((id) => ({
    id,
    label: DOCUMENTS_SUMMARY_CARD_LABELS[id],
    info: DOCUMENTS_SUMMARY_CARD_INFO[id],
    value: values[id],
    detail: details[id],
  }));
}

export function buildUnavailableDocumentsSummaryCards(
  detail: string
): readonly DocumentsSummaryCard[] {
  return DOCUMENTS_SUMMARY_CARD_IDS.map((id) => ({
    id,
    label: DOCUMENTS_SUMMARY_CARD_LABELS[id],
    info: DOCUMENTS_SUMMARY_CARD_INFO[id],
    value: null,
    detail,
  }));
}

export const DOCUMENTS_SUMMARY_TOTAL_DETAIL = "Matching current filters";

export const DocumentsSummaryUnavailableReason = {
  ReadFailed: "read-failed",
} as const;
export type DocumentsSummaryUnavailableReason =
  (typeof DocumentsSummaryUnavailableReason)[keyof typeof DocumentsSummaryUnavailableReason];

export const DOCUMENTS_SUMMARY_UNAVAILABLE_DETAILS: Record<
  DocumentsSummaryUnavailableReason,
  string
> = {
  [DocumentsSummaryUnavailableReason.ReadFailed]: "Couldn't load this figure",
};

export function documentsSummaryDenominatorDetail(total: number): string {
  return `Of ${formatNumber(total)} in this view`;
}

export function documentsSummaryWindowDetail(windowDays: number): string {
  if (windowDays === 1) {
    return "In the last day";
  }
  return `In the last ${formatNumber(windowDays)} days`;
}

export const DOCUMENTS_SUMMARY_PROVENANCE_ABSENT_DETAIL =
  "Session provenance not loaded for this search";
