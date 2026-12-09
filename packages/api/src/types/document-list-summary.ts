import type { DocumentType } from "./document.ts";

export const DOCUMENT_SUMMARY_WINDOW_DAYS = 7;

export type DocumentListSummary = {
  appliedArtifactIds?: string[];
  trendlines?: DocumentSummaryTrendlines;
  appliedTypes?: DocumentType[];
  total: number;
  producedByAgentSessions: number;
  updatedInWindow: number;
  neverEdited: number;
  windowDays: number;
};

export const DOCUMENT_METRIC_TREND_DAYS = 14;

export type DocumentSummaryTrendlines = {
  startDate: string;
  endDate: string;
  total: number[];
  producedByAgentSessions: number[];
  updatedInWindow: number[];
};

export function documentMetricTrendStart(now: Date): Date {
  return new Date(
    Date.UTC(
      now.getUTCFullYear(),
      now.getUTCMonth(),
      now.getUTCDate() - DOCUMENT_METRIC_TREND_DAYS + 1
    )
  );
}

export const DOCUMENT_SUMMARY_ID_BATCH_SIZE = 100;
