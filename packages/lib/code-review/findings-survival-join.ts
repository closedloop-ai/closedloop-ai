import {
  type AgentComponentFindingsFunnelReading,
  AgentComponentFindingsFunnelState,
} from "@repo/api/src/types/agent-component-findings-funnel";
import {
  type FindingsSurvivalCorrelation,
  findingsSurvivalCorrelation,
  findingsSurvivalPartialPearson,
  findingsSurvivalPearson,
} from "./findings-survival-correlation.ts";

export const FINDINGS_SURVIVAL_WINDOW_DAYS = [14, 21] as const;

export const FINDINGS_SURVIVAL_CONFOUNDS = [
  "Reverse causation: careful authors attract fewer findings AND write stickier code.",
  "Volume: stickiness is a ratio, so net new lines must be held constant or the comparison rewards whoever wrote least.",
  "Selection: reviewers are not randomly assigned to work.",
  "Moved/real split: survival is taken on the real-churn basis, because a verbatim relocation is not rework.",
  "Window length: a 14d or 21d window cannot see a defect found at 30d.",
] as const;

export const FindingsSurvivalExclusion = {
  UnattributableLines: "unattributable_lines",
  InadmissibleLines: "inadmissible_lines",
  MissingSurvivalWindow: "missing_survival_window",
  EmptySurvivalBase: "empty_survival_base",
  InadmissibleSurvivalObservation: "inadmissible_survival_observation",
  NoReportingReviewer: "no_reporting_reviewer",
  NoApplicableReviewer: "no_applicable_reviewer",
  InadmissibleConfirmedFindings: "inadmissible_confirmed_findings",
  DuplicateAgent: "duplicate_agent",
  InadmissibleSpan: "inadmissible_span",
  SpanMismatch: "span_mismatch",
} as const;
export type FindingsSurvivalExclusion =
  (typeof FindingsSurvivalExclusion)[keyof typeof FindingsSurvivalExclusion];

export type AgentLineSurvivalObservation = {
  windowDays: number;
  baseLines: number;
  survivedLines: number;
  movedLines: number;
};

export type AgentFindingsSurvivalInput = {
  agentId: string;
  observedSpanDays: number;
  linesAdded?: number;
  linesRemoved?: number;
  reviewerFindings: readonly AgentComponentFindingsFunnelReading[];
  survival: readonly AgentLineSurvivalObservation[];
};

export type AgentLineSurvivalFigure = {
  windowDays: number;
  baseLines: number;
  realSurvivedLines: number;
  realChurnedLines: number;
  survivalRate: number;
};

export type AgentFindingsSurvivalRow = {
  agentId: string;
  observedSpanDays: number;
  linesAdded: number;
  linesRemoved: number;
  netNewLines: number;
  survival: readonly AgentLineSurvivalFigure[];
  confirmedFindings: number;
  reportingReviewers: number;
  notApplicableReviewers: number;
  populationReviewers: number;
};

export type FindingsSurvivalExclusionRecord = {
  agentId: string;
  reason: FindingsSurvivalExclusion;
};

export type AgentFindingsSurvivalJoin = {
  anchorCommit: string;
  windowDays: readonly number[];
  rows: readonly AgentFindingsSurvivalRow[];
  cohortAgents: number;
  populationAgents: number;
  excludedAgents: number;
  exclusions: readonly FindingsSurvivalExclusionRecord[];
  volumeControlledCorrelation: FindingsSurvivalCorrelation;
  rawCorrelation: FindingsSurvivalCorrelation;
  correlationWindowDays: number;
  confounds: readonly string[];
};

export function agentLineSurvivalFigure(
  observation: AgentLineSurvivalObservation
): AgentLineSurvivalFigure | undefined {
  const { windowDays, baseLines, survivedLines, movedLines } = observation;
  if (
    isAgentLineSurvivalObservationAdmissible(observation) === false ||
    baseLines <= 0
  ) {
    return undefined;
  }
  const positionallyChurned = baseLines - survivedLines;
  const relocated = Math.min(movedLines, positionallyChurned);
  const realSurvivedLines = survivedLines + relocated;
  return {
    windowDays,
    baseLines,
    realSurvivedLines,
    realChurnedLines: positionallyChurned - relocated,
    survivalRate: realSurvivedLines / baseLines,
  };
}

function reviewerTotals(
  readings: readonly AgentComponentFindingsFunnelReading[]
): {
  confirmedFindings: number | undefined;
  reportingReviewers: number;
  notApplicableReviewers: number;
} {
  let confirmedFindings = 0;
  let reportingReviewers = 0;
  let notApplicableReviewers = 0;
  for (const reading of readings) {
    if (reading.state === AgentComponentFindingsFunnelState.NotApplicable) {
      notApplicableReviewers += 1;
      continue;
    }
    if (reading.state !== AgentComponentFindingsFunnelState.Measured) {
      continue;
    }
    reportingReviewers += 1;
    confirmedFindings += reading.findingsConfirmed;
  }
  return {
    confirmedFindings: Number.isSafeInteger(confirmedFindings)
      ? confirmedFindings
      : undefined,
    reportingReviewers,
    notApplicableReviewers,
  };
}

function agentRow(
  input: AgentFindingsSurvivalInput,
  windowDays: readonly number[],
  correlationWindowDays: number
): AgentFindingsSurvivalRow | FindingsSurvivalExclusion {
  const { linesAdded, linesRemoved, observedSpanDays } = input;
  if (!(Number.isSafeInteger(observedSpanDays) && observedSpanDays > 0)) {
    return FindingsSurvivalExclusion.InadmissibleSpan;
  }
  if (observedSpanDays !== correlationWindowDays) {
    return FindingsSurvivalExclusion.SpanMismatch;
  }
  if (linesAdded === undefined || linesRemoved === undefined) {
    return FindingsSurvivalExclusion.UnattributableLines;
  }
  if (
    !(Number.isSafeInteger(linesAdded) && Number.isSafeInteger(linesRemoved)) ||
    linesAdded < 0 ||
    linesRemoved < 0
  ) {
    return FindingsSurvivalExclusion.InadmissibleLines;
  }
  const survival: AgentLineSurvivalFigure[] = [];
  for (const days of windowDays) {
    const observation = input.survival.find(
      (candidate) => candidate.windowDays === days
    );
    if (observation === undefined) {
      return FindingsSurvivalExclusion.MissingSurvivalWindow;
    }
    if (isAgentLineSurvivalObservationAdmissible(observation) === false) {
      return FindingsSurvivalExclusion.InadmissibleSurvivalObservation;
    }
    const figure = agentLineSurvivalFigure(observation);
    if (figure === undefined) {
      return FindingsSurvivalExclusion.EmptySurvivalBase;
    }
    survival.push(figure);
  }
  const { confirmedFindings, reportingReviewers, notApplicableReviewers } =
    reviewerTotals(input.reviewerFindings);
  if (confirmedFindings === undefined) {
    return FindingsSurvivalExclusion.InadmissibleConfirmedFindings;
  }
  if (reportingReviewers === 0) {
    return notApplicableReviewers === input.reviewerFindings.length &&
      notApplicableReviewers > 0
      ? FindingsSurvivalExclusion.NoApplicableReviewer
      : FindingsSurvivalExclusion.NoReportingReviewer;
  }
  return {
    agentId: input.agentId,
    observedSpanDays,
    linesAdded,
    linesRemoved,
    netNewLines: linesAdded - linesRemoved,
    survival,
    confirmedFindings,
    reportingReviewers,
    notApplicableReviewers,
    populationReviewers: input.reviewerFindings.length,
  };
}

function isAgentLineSurvivalObservationAdmissible(
  observation: AgentLineSurvivalObservation
): boolean {
  const { baseLines, survivedLines, movedLines } = observation;
  return (
    Number.isSafeInteger(baseLines) &&
    Number.isSafeInteger(survivedLines) &&
    Number.isSafeInteger(movedLines) &&
    baseLines >= 0 &&
    survivedLines >= 0 &&
    movedLines >= 0 &&
    survivedLines <= baseLines
  );
}

export function buildAgentFindingsSurvivalJoin(options: {
  anchorCommit: string;
  inputs: readonly AgentFindingsSurvivalInput[];
  windowDays?: readonly number[];
  correlationWindowDays?: number;
}): AgentFindingsSurvivalJoin {
  const windowDays = assertWindowDays(
    options.windowDays ?? FINDINGS_SURVIVAL_WINDOW_DAYS
  );
  const correlationWindowDays =
    options.correlationWindowDays ?? Math.max(...windowDays);
  if (!windowDays.includes(correlationWindowDays)) {
    throw new Error(
      `correlationWindowDays ${correlationWindowDays} is not one of the requested windows ${windowDays.join(", ")}`
    );
  }
  const duplicated = duplicateAgentIds(options.inputs);
  const rows: AgentFindingsSurvivalRow[] = [];
  const exclusions: FindingsSurvivalExclusionRecord[] = [];
  for (const input of options.inputs) {
    if (duplicated.has(input.agentId)) {
      exclusions.push({
        agentId: input.agentId,
        reason: FindingsSurvivalExclusion.DuplicateAgent,
      });
      continue;
    }
    const result = agentRow(input, windowDays, correlationWindowDays);
    if (typeof result === "string") {
      exclusions.push({ agentId: input.agentId, reason: result });
      continue;
    }
    rows.push(result);
  }
  const paired = rows.flatMap((row) => {
    const figure = row.survival.find(
      (candidate) => candidate.windowDays === correlationWindowDays
    );
    return figure === undefined ? [] : [{ row, figure }];
  });
  const findings = paired.map(({ row }) => row.confirmedFindings);
  const survivalRates = paired.map(({ figure }) => figure.survivalRate);
  const volumes = paired.map(({ row }) => row.netNewLines);
  return {
    anchorCommit: options.anchorCommit,
    windowDays,
    rows,
    cohortAgents: rows.length,
    populationAgents: options.inputs.length,
    excludedAgents: exclusions.length,
    exclusions,
    volumeControlledCorrelation: findingsSurvivalCorrelation(
      findingsSurvivalPartialPearson(findings, survivalRates, volumes),
      paired.length,
      1
    ),
    rawCorrelation: findingsSurvivalCorrelation(
      findingsSurvivalPearson(findings, survivalRates),
      paired.length,
      0
    ),
    correlationWindowDays,
    confounds: FINDINGS_SURVIVAL_CONFOUNDS,
  };
}

export function findingsSurvivalExclusionCounts(
  join: AgentFindingsSurvivalJoin
): Record<FindingsSurvivalExclusion, number> {
  const counts = Object.fromEntries(
    Object.values(FindingsSurvivalExclusion).map((reason) => [reason, 0])
  ) as Record<FindingsSurvivalExclusion, number>;
  for (const exclusion of join.exclusions) {
    counts[exclusion.reason] += 1;
  }
  return counts;
}

function assertWindowDays(windowDays: readonly number[]): readonly number[] {
  if (windowDays.length === 0) {
    throw new Error("windowDays must name at least one window");
  }
  for (const days of windowDays) {
    if (!(Number.isSafeInteger(days) && days > 0)) {
      throw new Error(`windowDays must be whole positive days, got ${days}`);
    }
  }
  if (new Set(windowDays).size !== windowDays.length) {
    throw new Error(
      `windowDays must not repeat a window: ${windowDays.join(", ")}`
    );
  }
  return windowDays;
}

function duplicateAgentIds(
  inputs: readonly AgentFindingsSurvivalInput[]
): ReadonlySet<string> {
  const seen = new Set<string>();
  const duplicated = new Set<string>();
  for (const input of inputs) {
    if (seen.has(input.agentId)) {
      duplicated.add(input.agentId);
      continue;
    }
    seen.add(input.agentId);
  }
  return duplicated;
}
