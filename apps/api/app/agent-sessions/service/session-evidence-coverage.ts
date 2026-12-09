import { Harness } from "@repo/api/src/types/agent-component";
import { isTranscriptBlobBehind } from "@repo/api/src/types/agent-session-cloud-sync-reconcile";
import { SessionEvidenceCoverage } from "@repo/api/src/types/session-evidence-coverage-constants";
import { TranscriptDisposition } from "@repo/api/src/types/transcript-disposition-constants";
import { log } from "@repo/observability/log";
import { FixedWindowRateLimiter } from "@/lib/fixed-window-rate-limiter";

export type SessionEvidenceInput = {
  transcriptDisposition: TranscriptDisposition;
  derivedEventCount: number;
  derivedEventsTruncated: boolean;
  readableSubagentTranscriptCount: number;
  hasMetricRollup: boolean;
  hasSessionSpan: boolean;
};

export function resolveSessionEvidenceCoverage(
  input: SessionEvidenceInput
): SessionEvidenceCoverage {
  if (isTranscriptBlobBehind(input.transcriptDisposition)) {
    return SessionEvidenceCoverage.Pending;
  }
  switch (input.transcriptDisposition) {
    case TranscriptDisposition.Synced:
    case TranscriptDisposition.Stale:
      return SessionEvidenceCoverage.MainReadable;
    case TranscriptDisposition.NeverExpected:
      return SessionEvidenceCoverage.NotApplicable;
    case TranscriptDisposition.FailedPermanent:
      return hasIndependentEvidence(input)
        ? SessionEvidenceCoverage.MetadataOnly
        : SessionEvidenceCoverage.NoEvidence;
    case TranscriptDisposition.Syncing:
    case TranscriptDisposition.FailedTransient:
      return SessionEvidenceCoverage.Pending;
    default: {
      const exhaustive: never = input.transcriptDisposition;
      return exhaustive;
    }
  }
}

export function isMixedEvidenceCoverage(
  coverage: SessionEvidenceCoverage
): boolean {
  return coverage === SessionEvidenceCoverage.MetadataOnly;
}

export const SESSION_EVIDENCE_METADATA_ONLY_EVENT =
  "agent_session_evidence_metadata_only";

export const SESSION_EVIDENCE_EMISSION_WINDOW_MS = 60_000;

export const SESSION_EVIDENCE_EMISSION_MAX_ENTRIES = 10_000;

export const UNRECOGNIZED_EVIDENCE_HARNESS = "unknown";

export type SessionEvidenceHarness =
  | Harness
  | typeof UNRECOGNIZED_EVIDENCE_HARNESS;

export type SessionEvidenceContext = {
  organizationId: string;
  sessionId: string;
  harness: string;
};

export function reportSessionEvidenceCoverage(
  coverage: SessionEvidenceCoverage,
  context: SessionEvidenceContext,
  input: SessionEvidenceInput
): void {
  if (!isMixedEvidenceCoverage(coverage)) {
    return;
  }
  if (
    !emissionBudget.attempt(
      [coverage, input.transcriptDisposition, context.organizationId].join(
        EMISSION_KEY_DELIMITER
      ),
      Date.now()
    )
  ) {
    return;
  }
  log.warn(SESSION_EVIDENCE_METADATA_ONLY_EVENT, {
    organizationId: context.organizationId,
    sessionId: context.sessionId,
    harness: classifyEvidenceHarness(context.harness),
    coverage,
    transcriptDisposition: input.transcriptDisposition,
    derivedEventCount: input.derivedEventCount,
    derivedEventsTruncated: input.derivedEventsTruncated,
    readableSubagentTranscriptCount: input.readableSubagentTranscriptCount,
    hasMetricRollup: input.hasMetricRollup,
    hasSessionSpan: input.hasSessionSpan,
  });
}

function classifyEvidenceHarness(harness: string): SessionEvidenceHarness {
  const trimmed = harness.trim();
  for (const known of RECORDED_HARNESSES) {
    if (known === trimmed) {
      return known;
    }
  }
  return UNRECOGNIZED_EVIDENCE_HARNESS;
}

export function resetSessionEvidenceEmissionBudget(): void {
  emissionBudget.clear();
}

function hasIndependentEvidence(input: SessionEvidenceInput): boolean {
  return (
    input.derivedEventCount > 0 ||
    input.readableSubagentTranscriptCount > 0 ||
    input.hasMetricRollup ||
    input.hasSessionSpan
  );
}

const emissionBudget = new FixedWindowRateLimiter({
  maxEntries: SESSION_EVIDENCE_EMISSION_MAX_ENTRIES,
  maxRequests: 1,
  windowMs: SESSION_EVIDENCE_EMISSION_WINDOW_MS,
});

const EMISSION_KEY_DELIMITER = "|";

const RECORDED_HARNESSES: readonly Harness[] = Object.values(Harness);
