import type { TranscriptAvailabilitySummary } from "@repo/api/src/types/desktop-transcripts";
import type { TranscriptDisposition } from "@repo/api/src/types/transcript-disposition-constants";
import {
  isTranscriptReadable,
  MAIN_FILE_KEY,
} from "../transcript-availability";
import type { SessionEvidenceInput } from "./session-evidence-coverage";

export type SessionEvidenceRollupFields = {
  startedAt: Date | null;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
};

export type SessionEvidenceInputSource = {
  transcriptDisposition: TranscriptDisposition;
  turnItemCount: number;
  eventsTruncated: boolean;
  transcripts: TranscriptAvailabilitySummary[];
  rollup: SessionEvidenceRollupFields;
  estimatedCostUsd: number | null;
};

export function buildSessionEvidenceInput(
  source: SessionEvidenceInputSource
): SessionEvidenceInput {
  return {
    transcriptDisposition: source.transcriptDisposition,
    derivedEventCount: source.turnItemCount,
    derivedEventsTruncated: source.eventsTruncated,
    readableSubagentTranscriptCount: source.transcripts.filter(
      (summary) =>
        summary.fileKey !== MAIN_FILE_KEY &&
        isTranscriptReadable(summary.availability)
    ).length,
    hasMetricRollup:
      (source.estimatedCostUsd !== null && source.estimatedCostUsd > 0) ||
      source.rollup.inputTokens > 0 ||
      source.rollup.outputTokens > 0 ||
      source.rollup.cacheReadTokens > 0 ||
      source.rollup.cacheWriteTokens > 0,
    hasSessionSpan: source.rollup.startedAt !== null,
  };
}
