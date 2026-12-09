import type { AgentSessionDetail } from "@repo/api/src/types/agent-session";
import { SessionEvidenceCoverage } from "@repo/api/src/types/session-evidence-coverage-constants";
import { TRACE_LATER_ACTIVITY_UNREAD_LEGEND } from "@repo/app/shared/lib/trace-truncation-copy";

export const TIMELINE_EVIDENCE_COVERAGE_LEGEND =
  "Bars cover synced activity only, which may not span the whole session.";

export type TimelineCoverageDisclosureInput = {
  bucketCount: number;
  disclosureEnabled: boolean;
  evidenceCoverage: AgentSessionDetail["evidenceCoverage"];
};

export function resolveTimelineCoverageLegend(
  input: TimelineCoverageDisclosureInput
): string | null {
  if (!input.disclosureEnabled) {
    return null;
  }
  if (input.evidenceCoverage !== SessionEvidenceCoverage.MetadataOnly) {
    return null;
  }
  if (input.bucketCount <= 0) {
    return null;
  }
  return TIMELINE_EVIDENCE_COVERAGE_LEGEND;
}

export function composeTimelineLegend(
  notes: readonly (string | null)[]
): string | null {
  const present = notes.filter((note): note is string => note !== null);
  return present.length === 0 ? null : present.join(LEGEND_SEPARATOR);
}

const LEGEND_SEPARATOR = " · ";

export type TimelineTruncatedTilingInput = {
  bucketCount: number;
  rowsTruncated: boolean | null | undefined;
};

export function resolveTimelineTruncatedTilingLegend(
  input: TimelineTruncatedTilingInput
): string | null {
  if (input.rowsTruncated !== true) {
    return null;
  }
  if (input.bucketCount <= 0) {
    return null;
  }
  return TRACE_LATER_ACTIVITY_UNREAD_LEGEND;
}
