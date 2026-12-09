import {
  BranchMetricDisclosure,
  type BranchMetricResult,
  type BranchMetricWindow,
} from "@repo/api/src/types/branch-metrics";
import { isValidNonnegative } from "./branch-cost-evidence";
import { reconcilePullRequests } from "./branch-list-metric-reconcilers";
import type { BranchListMetricInput } from "./branch-list-metrics";
import {
  complete,
  emptyCohortResult,
  hasNoMeasuredPopulation,
  noData,
  notApplicable,
  partial,
  unavailable,
} from "./branch-metric-results";
import { buildBranchMetricSeriesWindows } from "./branch-metric-series";
import type { AdjacentBranchMetricWindows } from "./branch-metric-windows";
import {
  decidedPullRequestIdentityCount,
  pullRequestClosedUnmergedInWindow,
  pullRequestCoverageIsComplete,
  pullRequestMergedInWindow,
} from "./branch-pull-request-evidence";

export type BranchMetricPullRequestWindowFacts = {
  merged: number;
  sized: number;
  medianSize: number | null;
  closedUnmerged: number;
  decidedIdentities: number;
};

export type BranchMetricPullRequestFacts = {
  conflicted: boolean;
  windows: ReadonlyMap<string, BranchMetricPullRequestWindowFacts>;
};

export function branchMetricWindowKey(window: BranchMetricWindow): string {
  return `${window.startAt ?? ""}/${window.endAt}`;
}

export function branchMetricFactWindows(
  windows: AdjacentBranchMetricWindows
): BranchMetricWindow[] {
  const all = [
    windows.current,
    ...(windows.requested ? [windows.requested] : []),
    ...(windows.prior ? [windows.prior] : []),
    ...buildBranchMetricSeriesWindows(windows.current),
  ];
  return [
    ...new Map(all.map((window) => [branchMetricWindowKey(window), window])),
  ].map(([, window]) => window);
}

export function calculateMedianPrSize(
  input: BranchListMetricInput,
  window: BranchMetricWindow
): BranchMetricResult<number> {
  if (hasNoMeasuredPopulation(input)) {
    return emptyCohortResult(input);
  }
  if (input.pullRequestFacts) {
    return medianPrSizeFromFacts(
      input.pullRequestFacts,
      window,
      pullRequestCoverageIsComplete(input, window)
    );
  }
  if (!hasPullRequestEvidence(input)) {
    return unavailable();
  }
  const coverageComplete = pullRequestCoverageIsComplete(input, window);
  const reconciled = reconcilePullRequests(input.pullRequests ?? []);
  const merged = reconciled.values.filter((pullRequest) =>
    pullRequestMergedInWindow(pullRequest, window)
  );
  if (merged.length === 0) {
    return coverageComplete && !reconciled.conflicted
      ? noData()
      : unavailable();
  }
  const knownSizes = merged.flatMap((pullRequest) => {
    if (
      !(
        isValidNonnegative(pullRequest.additions) &&
        isValidNonnegative(pullRequest.deletions)
      )
    ) {
      return [];
    }
    return [pullRequest.additions + pullRequest.deletions];
  });
  if (knownSizes.length === 0) {
    return unavailable();
  }
  knownSizes.sort((left, right) => left - right);
  const middle = Math.floor(knownSizes.length / 2);
  const value =
    knownSizes.length % 2 === 0
      ? (knownSizes[middle - 1] + knownSizes[middle]) / 2
      : knownSizes[middle];
  const populationIsProvable = coverageComplete && !reconciled.conflicted;
  if (knownSizes.length < merged.length) {
    if (populationIsProvable) {
      return partial(
        value,
        knownSizes.length,
        merged.length,
        BranchMetricDisclosure.PrIncomplete
      );
    }
    return partial(
      value,
      undefined,
      undefined,
      BranchMetricDisclosure.PrIncomplete
    );
  }
  if (populationIsProvable) {
    return complete(value);
  }
  return partial(
    value,
    undefined,
    undefined,
    BranchMetricDisclosure.PrCoverageIncomplete
  );
}

export function calculateMergeRate(
  input: BranchListMetricInput,
  window: BranchMetricWindow
): BranchMetricResult<number> {
  if (hasNoMeasuredPopulation(input)) {
    return emptyCohortResult(input);
  }
  if (input.pullRequestFacts) {
    return mergeRateFromFacts(
      input.pullRequestFacts,
      window,
      pullRequestCoverageIsComplete(input, window)
    );
  }
  if (!hasPullRequestEvidence(input)) {
    return unavailable();
  }
  const coverageComplete = pullRequestCoverageIsComplete(input, window);
  const reconciled = reconcilePullRequests(input.pullRequests ?? []);
  const pullRequests = reconciled.values;
  const merged = pullRequests.filter((pullRequest) =>
    pullRequestMergedInWindow(pullRequest, window)
  );
  const closedUnmerged = pullRequests.filter((pullRequest) =>
    pullRequestClosedUnmergedInWindow(pullRequest, window)
  );
  const decided = merged.length + closedUnmerged.length;
  if (decided === 0) {
    return coverageComplete && !reconciled.conflicted
      ? notApplicable()
      : unavailable();
  }
  const value = (merged.length / decided) * 100;
  if (coverageComplete && !reconciled.conflicted) {
    return complete(value);
  }
  if (!coverageComplete) {
    return partial(
      value,
      undefined,
      undefined,
      BranchMetricDisclosure.PrCoverageIncomplete
    );
  }
  return partial(
    value,
    decided,
    decidedPullRequestIdentityCount(input.pullRequests ?? [], window),
    BranchMetricDisclosure.PrCoverageIncomplete
  );
}

function medianPrSizeFromFacts(
  facts: BranchMetricPullRequestFacts,
  window: BranchMetricWindow,
  coverageComplete: boolean
): BranchMetricResult<number> {
  const counts = facts.windows.get(branchMetricWindowKey(window));
  if (!counts) {
    return unavailable();
  }
  const populationIsProvable = coverageComplete && !facts.conflicted;
  if (counts.merged === 0) {
    return populationIsProvable ? noData() : unavailable();
  }
  if (counts.medianSize === null) {
    return unavailable();
  }
  if (counts.sized < counts.merged) {
    return populationIsProvable
      ? partial(
          counts.medianSize,
          counts.sized,
          counts.merged,
          BranchMetricDisclosure.PrIncomplete
        )
      : partial(
          counts.medianSize,
          undefined,
          undefined,
          BranchMetricDisclosure.PrIncomplete
        );
  }
  return populationIsProvable
    ? complete(counts.medianSize)
    : partial(
        counts.medianSize,
        undefined,
        undefined,
        BranchMetricDisclosure.PrCoverageIncomplete
      );
}

function mergeRateFromFacts(
  facts: BranchMetricPullRequestFacts,
  window: BranchMetricWindow,
  coverageComplete: boolean
): BranchMetricResult<number> {
  const counts = facts.windows.get(branchMetricWindowKey(window));
  if (!counts) {
    return unavailable();
  }
  const decided = counts.merged + counts.closedUnmerged;
  if (decided === 0) {
    return coverageComplete && !facts.conflicted
      ? notApplicable()
      : unavailable();
  }
  const value = (counts.merged / decided) * 100;
  if (!coverageComplete) {
    return partial(
      value,
      undefined,
      undefined,
      BranchMetricDisclosure.PrCoverageIncomplete
    );
  }
  return facts.conflicted
    ? partial(
        value,
        decided,
        counts.decidedIdentities,
        BranchMetricDisclosure.PrCoverageIncomplete
      )
    : complete(value);
}

function hasPullRequestEvidence(input: BranchListMetricInput): boolean {
  return (
    input.pullRequests !== undefined &&
    input.pullRequestCoverageComplete !== undefined
  );
}
