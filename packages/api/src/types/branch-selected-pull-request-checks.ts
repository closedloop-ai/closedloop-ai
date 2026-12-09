import type { GitHubAccessDenialReason } from "./github.ts";
import {
  SelectedPullRequestChecksCompleteness,
  type SelectedPullRequestChecksEvidence,
  type SelectedPullRequestChecksEvidenceResult,
} from "./selected-pull-request-checks-evidence.ts";
import type {
  SelectedPullRequestEvidenceAvailability,
  SelectedPullRequestEvidenceUnavailableReason,
} from "./selected-pull-request-evidence.ts";

export const BranchSelectedPullRequestChecksAvailability = {
  Available: "available",
  Unavailable: "unavailable",
} as const;
export type BranchSelectedPullRequestChecksAvailability =
  (typeof BranchSelectedPullRequestChecksAvailability)[keyof typeof BranchSelectedPullRequestChecksAvailability];

export const BranchSelectedPullRequestChecksSummary = {
  Failing: "failing",
  NotApplicable: "not_applicable",
  Partial: "partial",
  Pending: "pending",
  Successful: "successful",
} as const;
export type BranchSelectedPullRequestChecksSummary =
  (typeof BranchSelectedPullRequestChecksSummary)[keyof typeof BranchSelectedPullRequestChecksSummary];

export const BranchSelectedPullRequestChecksUnavailableSource = {
  Access: "access",
  Evidence: "evidence",
} as const;
export type BranchSelectedPullRequestChecksUnavailableSource =
  (typeof BranchSelectedPullRequestChecksUnavailableSource)[keyof typeof BranchSelectedPullRequestChecksUnavailableSource];

export type BranchSelectedPullRequestChecks =
  SelectedPullRequestChecksEvidence & {
    summary: BranchSelectedPullRequestChecksSummary;
  };

type AccessUnavailable = {
  status: typeof BranchSelectedPullRequestChecksAvailability.Unavailable;
  source: typeof BranchSelectedPullRequestChecksUnavailableSource.Access;
  reason: GitHubAccessDenialReason;
  retryAfterSeconds?: number | null;
};

type EvidenceUnavailable = {
  status: typeof BranchSelectedPullRequestChecksAvailability.Unavailable;
  source: typeof BranchSelectedPullRequestChecksUnavailableSource.Evidence;
  reason: SelectedPullRequestEvidenceUnavailableReason;
  retryAfterSeconds?: number | null;
};

export type BranchSelectedPullRequestChecksResponse =
  | {
      status: typeof BranchSelectedPullRequestChecksAvailability.Available;
      value: BranchSelectedPullRequestChecks;
    }
  | AccessUnavailable
  | EvidenceUnavailable;

export function projectBranchSelectedPullRequestChecks(
  evidence: SelectedPullRequestChecksEvidence
): BranchSelectedPullRequestChecksResponse {
  return {
    status: BranchSelectedPullRequestChecksAvailability.Available,
    value: { ...evidence, summary: summaryFor(evidence) },
  };
}

export function branchSelectedPullRequestChecksAccessUnavailable(
  reason: GitHubAccessDenialReason,
  retryAfterSeconds?: number | null
): BranchSelectedPullRequestChecksResponse {
  return {
    status: BranchSelectedPullRequestChecksAvailability.Unavailable,
    source: BranchSelectedPullRequestChecksUnavailableSource.Access,
    reason,
    ...(retryAfterSeconds === undefined ? {} : { retryAfterSeconds }),
  };
}

export function branchSelectedPullRequestChecksEvidenceUnavailable(
  result: Extract<
    SelectedPullRequestChecksEvidenceResult,
    { status: typeof SelectedPullRequestEvidenceAvailability.Unavailable }
  >
): BranchSelectedPullRequestChecksResponse {
  return {
    status: BranchSelectedPullRequestChecksAvailability.Unavailable,
    source: BranchSelectedPullRequestChecksUnavailableSource.Evidence,
    reason: result.reason,
    ...(result.retryAfterSeconds === undefined
      ? {}
      : { retryAfterSeconds: result.retryAfterSeconds }),
  };
}

function summaryFor(
  evidence: SelectedPullRequestChecksEvidence
): BranchSelectedPullRequestChecksSummary {
  if (
    evidence.coverage.completeness !==
    SelectedPullRequestChecksCompleteness.Complete
  ) {
    return BranchSelectedPullRequestChecksSummary.Partial;
  }
  if (evidence.counts.failing > 0) {
    return BranchSelectedPullRequestChecksSummary.Failing;
  }
  if (evidence.counts.pending > 0) {
    return BranchSelectedPullRequestChecksSummary.Pending;
  }
  if (evidence.counts.successful > 0) {
    return BranchSelectedPullRequestChecksSummary.Successful;
  }
  return BranchSelectedPullRequestChecksSummary.NotApplicable;
}
