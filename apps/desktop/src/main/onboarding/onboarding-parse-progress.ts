import { AnalysisParserActivity } from "../../shared/transcript-analysis-eta-contract.js";
import type { IngestProgressReport } from "../collectors/engine/collector-manager-ingest-progress.js";

export type OnboardingParseProgressReading = {
  remainingBytes: number | null;
  activity: AnalysisParserActivity;
};

export type OnboardingParseProgressInput = {
  report: IngestProgressReport;
  remainingPendingBytes: number | null;
};

export const PARSE_PROGRESS_UNMEASURED: OnboardingParseProgressReading = {
  activity: AnalysisParserActivity.Running,
  remainingBytes: null,
};

export function readOnboardingParseProgress(
  input: OnboardingParseProgressInput
): OnboardingParseProgressReading {
  const { report } = input;
  return {
    activity: resolveActivity(report),
    remainingBytes: resolveRemainingBytes(report, input.remainingPendingBytes),
  };
}

function resolveActivity(report: IngestProgressReport): AnalysisParserActivity {
  if (report.timedOut || report.retriesExhausted) {
    return AnalysisParserActivity.Failed;
  }
  if (report.importParked) {
    return AnalysisParserActivity.Paused;
  }
  return AnalysisParserActivity.Running;
}

function resolveRemainingBytes(
  report: IngestProgressReport,
  remainingPendingBytes: number | null
): number | null {
  if (remainingPendingBytes !== null) {
    return remainingPendingBytes;
  }
  if (report.complete && !report.preparing) {
    return 0;
  }
  return null;
}
