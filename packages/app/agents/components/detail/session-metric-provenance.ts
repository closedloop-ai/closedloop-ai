import type { AgentSessionDetail } from "@repo/api/src/types/agent-session";
import { SessionEvidenceCoverage } from "@repo/api/src/types/session-evidence-coverage-constants";

export const SessionProvenanceMetric = {
  Cost: "cost",
  Duration: "duration",
  Tokens: "tokens",
} as const;
export type SessionProvenanceMetric =
  (typeof SessionProvenanceMetric)[keyof typeof SessionProvenanceMetric];

const METADATA_ONLY_NOTE: Record<SessionProvenanceMetric, string> = {
  [SessionProvenanceMetric.Cost]:
    "Priced from synced usage, not the transcript",
  [SessionProvenanceMetric.Duration]:
    "Timed from the recorded start, not the transcript",
  [SessionProvenanceMetric.Tokens]:
    "Counted from synced usage, not the transcript",
};

export function metricProvenanceNote(metric: SessionProvenanceMetric): string {
  return METADATA_ONLY_NOTE[metric];
}

export type SessionMetricProvenanceInput = {
  disclosureEnabled: boolean;
  evidenceCoverage: AgentSessionDetail["evidenceCoverage"];
  metric: SessionProvenanceMetric;
  valueIsSourceBacked: boolean;
};

export function resolveMetricProvenanceNote(
  input: SessionMetricProvenanceInput
): string | null {
  if (!input.disclosureEnabled) {
    return null;
  }
  if (input.evidenceCoverage !== SessionEvidenceCoverage.MetadataOnly) {
    return null;
  }
  if (!input.valueIsSourceBacked) {
    return null;
  }
  return METADATA_ONLY_NOTE[input.metric];
}

export function joinPropertySentences(
  ...sentences: readonly (string | null | undefined)[]
): string | undefined {
  const stated = sentences.filter(
    (sentence): sentence is string =>
      typeof sentence === "string" && sentence.length > 0
  );
  return stated.length > 0 ? stated.join(". ") : undefined;
}
