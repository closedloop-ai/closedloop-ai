import {
  analyzedCountFitsFound,
  type OnboardingAnalysisEstimate,
  OnboardingAnalysisEstimateStatus,
  type OnboardingAnalysisProgress,
  OnboardingAnalysisProgressStatus,
  OnboardingProgressOperand,
  type OnboardingSessionDiscovery,
  type OnboardingSessionSource,
  progressPercentFromRatio,
} from "../components/guided-onboarding-data";

export type OnboardingHarnessSessions = {
  harness: string;
  sessions: number;
};

export const OnboardingEnumerationQuality = {
  Whole: "whole",
  Withdrawn: "withdrawn",
} as const;
export type OnboardingEnumerationQuality =
  (typeof OnboardingEnumerationQuality)[keyof typeof OnboardingEnumerationQuality];

export type OnboardingParseBytes = {
  remaining: number;
  eligible: number;
};

export type OnboardingDiscoveryInput = {
  found: readonly OnboardingHarnessSessions[] | null;
  analyzed: readonly OnboardingHarnessSessions[] | null;
  absent: readonly string[];
  label: (harness: string) => string;
  logBytes: number | null;
  estimate: OnboardingAnalysisEstimate;
  quality: OnboardingEnumerationQuality;
  bytes: OnboardingParseBytes | null;
};

export type OnboardingDiscoveryFold = {
  discovery: OnboardingSessionDiscovery;
  progress: OnboardingAnalysisProgress;
};

export function foldOnboardingSessionDiscovery(
  input: OnboardingDiscoveryInput
): OnboardingDiscoveryFold {
  const counted = countableSessions(input);
  const reported = analyzedLookup(input.analyzed);
  const analyzedByHarness = statableAnalyzed(counted, reported);
  const analyzedUnstatable = reported !== null && analyzedByHarness === null;
  const ratioDeclined = !analyzedFitsFound(counted, analyzedByHarness);
  const analyzedWithheld =
    analyzedUnstatable || (analyzedByHarness !== null && ratioDeclined);
  const sources = buildSources(input, counted, analyzedByHarness, {
    analyzedUnstatable,
  });
  const sessionsFound = counted === null ? null : sumSessions(counted);
  const sessionsAnalyzed = sumAnalyzedSessions(counted, analyzedByHarness);

  const progress = deriveProgress(
    input,
    sessionsFound,
    ratioDeclined ? null : sessionsAnalyzed,
    analyzedWithheld
  );
  if (
    sessionsFound === null &&
    input.logBytes === null &&
    sources.length === 0 &&
    input.estimate.status === OnboardingAnalysisEstimateStatus.Unknown
  ) {
    return { discovery: { status: "unknown" }, progress };
  }
  return {
    discovery: {
      estimate: input.estimate,
      logBytes: input.logBytes,
      sessionsAnalyzed,
      sessionsFound,
      sources,
      status: "measured",
    },
    progress,
  };
}

function countableSessions(
  input: OnboardingDiscoveryInput
): readonly OnboardingHarnessSessions[] | null {
  if (
    input.found === null ||
    input.quality === OnboardingEnumerationQuality.Withdrawn
  ) {
    return null;
  }
  const countable = input.found.filter((entry) => entry.sessions > 0);
  return countable.length > 0 ? countable : null;
}

function analyzedLookup(
  analyzed: readonly OnboardingHarnessSessions[] | null
): Map<string, number> | null {
  if (analyzed === null) {
    return null;
  }
  return new Map(analyzed.map((entry) => [entry.harness, entry.sessions]));
}

function statableAnalyzed(
  counted: readonly OnboardingHarnessSessions[] | null,
  analyzedByHarness: Map<string, number> | null
): Map<string, number> | null {
  if (counted === null || analyzedByHarness === null) {
    return analyzedByHarness;
  }
  const impossible = counted.some((entry) => {
    const sessions = analyzedByHarness.get(entry.harness);
    return sessions !== undefined && !isStatableCount(sessions);
  });
  return impossible ? null : analyzedByHarness;
}

function isStatableCount(sessions: number): boolean {
  return Number.isSafeInteger(sessions) && sessions >= 0;
}

function analyzedFitsFound(
  counted: readonly OnboardingHarnessSessions[] | null,
  analyzedByHarness: Map<string, number> | null
): boolean {
  if (counted === null || analyzedByHarness === null) {
    return false;
  }
  return counted.every((entry) =>
    analyzedCountFitsFound(
      analyzedByHarness.get(entry.harness) ?? 0,
      entry.sessions
    )
  );
}

function sumSessions(entries: readonly OnboardingHarnessSessions[]): number {
  return entries.reduce((total, entry) => total + entry.sessions, 0);
}

function sumAnalyzedSessions(
  counted: readonly OnboardingHarnessSessions[] | null,
  analyzedByHarness: Map<string, number> | null
): number | null {
  if (counted === null || analyzedByHarness === null) {
    return null;
  }
  return counted.reduce(
    (total, entry) => total + (analyzedByHarness.get(entry.harness) ?? 0),
    0
  );
}

function buildSources(
  input: OnboardingDiscoveryInput,
  counted: readonly OnboardingHarnessSessions[] | null,
  analyzedByHarness: Map<string, number> | null,
  gap: { analyzedUnstatable: boolean }
): readonly OnboardingSessionSource[] {
  const countedRows = counted ?? [];
  const detected = countedRows.map((entry): OnboardingSessionSource => {
    const analyzed = analyzedByHarness
      ? (analyzedByHarness.get(entry.harness) ?? 0)
      : null;
    const withheld = isRowRatioWithheld(
      analyzed,
      entry.sessions,
      gap.analyzedUnstatable
    );
    return {
      detection: {
        analyzed,
        found: entry.sessions,
        status: "detected",
        ...(withheld ? { analyzedWithheld: true } : {}),
      },
      harness: entry.harness,
      label: input.label(entry.harness),
    };
  });
  const countedHarnesses = new Set(countedRows.map((entry) => entry.harness));
  const absent = input.absent
    .filter((harness) => !countedHarnesses.has(harness))
    .map(
      (harness): OnboardingSessionSource => ({
        detection: { status: "not-detected" },
        harness,
        label: input.label(harness),
      })
    );
  return [...detected, ...absent];
}

function deriveProgress(
  input: OnboardingDiscoveryInput,
  sessionsFound: number | null,
  sessionsAnalyzed: number | null,
  analyzedWithheld: boolean
): OnboardingAnalysisProgress {
  if (
    sessionsFound !== null &&
    sessionsAnalyzed !== null &&
    sessionsFound > 0
  ) {
    return measuredPercent(sessionsAnalyzed / sessionsFound);
  }
  if (input.bytes !== null && input.bytes.eligible > 0) {
    const done = input.bytes.eligible - input.bytes.remaining;
    return measuredPercent(done / input.bytes.eligible);
  }
  if (analyzedWithheld && sessionsFound !== null && sessionsFound > 0) {
    return {
      missing: OnboardingProgressOperand.AnalyzedSessions,
      status: OnboardingAnalysisProgressStatus.Unavailable,
    };
  }
  if (input.estimate.status === OnboardingAnalysisEstimateStatus.Complete) {
    return { percent: 100, status: OnboardingAnalysisProgressStatus.Measured };
  }
  return { status: OnboardingAnalysisProgressStatus.Unknown };
}

function measuredPercent(ratio: number): OnboardingAnalysisProgress {
  return {
    percent: progressPercentFromRatio(ratio),
    status: OnboardingAnalysisProgressStatus.Measured,
  };
}

function isRowRatioWithheld(
  analyzed: number | null,
  found: number,
  analyzedUnstatable: boolean
): boolean {
  if (analyzed === null) {
    return analyzedUnstatable;
  }
  return !analyzedCountFitsFound(analyzed, found);
}
