import type {
  SelectedPullRequestEvidenceAvailability,
  SelectedPullRequestEvidenceUnavailableReason,
  SelectedPullRequestIdentity,
  SelectedPullRequestRevision,
} from "./selected-pull-request-evidence.ts";

export const SelectedPullRequestCheckSourceKind = {
  CheckRun: "check_run",
  StatusContext: "status_context",
} as const;
export type SelectedPullRequestCheckSourceKind =
  (typeof SelectedPullRequestCheckSourceKind)[keyof typeof SelectedPullRequestCheckSourceKind];

export const SelectedPullRequestCheckCategory = {
  Failing: "failing",
  Neutral: "neutral",
  Pending: "pending",
  Successful: "successful",
} as const;
export type SelectedPullRequestCheckCategory =
  (typeof SelectedPullRequestCheckCategory)[keyof typeof SelectedPullRequestCheckCategory];

export const SelectedPullRequestChecksCompleteness = {
  Complete: "complete",
  Partial: "partial",
} as const;
export type SelectedPullRequestChecksCompleteness =
  (typeof SelectedPullRequestChecksCompleteness)[keyof typeof SelectedPullRequestChecksCompleteness];

export const SelectedPullRequestChecksPartialReason = {
  AcquisitionCapped: "acquisition_capped",
  AmbiguousSource: "ambiguous_source",
  CountMismatch: "count_mismatch",
  DuplicateProviderId: "duplicate_provider_id",
  MalformedContext: "malformed_context",
  PaginationStalled: "pagination_stalled",
  ProviderPageFailure: "provider_page_failure",
  UnknownOutcome: "unknown_outcome",
} as const;
export type SelectedPullRequestChecksPartialReason =
  (typeof SelectedPullRequestChecksPartialReason)[keyof typeof SelectedPullRequestChecksPartialReason];

export const SelectedPullRequestChecksHistoryMode = {
  LatestPerSourceFromProviderRollup: "latest_per_source_from_provider_rollup",
} as const;
export type SelectedPullRequestChecksHistoryMode =
  (typeof SelectedPullRequestChecksHistoryMode)[keyof typeof SelectedPullRequestChecksHistoryMode];

export type SelectedPullRequestCheckApp = {
  nodeId: string;
  databaseId: number | null;
  slug: string | null;
  name: string;
  url: string | null;
};

export type SelectedPullRequestCheck = {
  providerId: string;
  sourceIdentity: string;
  sourceKind: SelectedPullRequestCheckSourceKind;
  sourceApp: SelectedPullRequestCheckApp | null;
  name: string;
  providerStatus: string;
  providerConclusion: string | null;
  category: SelectedPullRequestCheckCategory;
  createdAt: string | null;
  startedAt: string | null;
  completedAt: string | null;
  targetUrl: string | null;
};

export type SelectedPullRequestChecksCounts = {
  providerExpected: number;
  providerReturned: number;
  normalizedAttempts: number;
  emitted: number;
  total: number;
  successful: number;
  failing: number;
  pending: number;
  neutral: number;
};

export type SelectedPullRequestChecksPagination = {
  pageSize: number;
  pagesFetched: number;
  acquisitionMaximum: number;
  reachedAcquisitionMaximum: boolean;
};

export type SelectedPullRequestChecksHistory = {
  mode: SelectedPullRequestChecksHistoryMode;
  providerLimit: null;
  rawAttempts: number;
  emittedSources: number;
};

export type SelectedPullRequestChecksInterruption = {
  reason: SelectedPullRequestEvidenceUnavailableReason;
  retryAfterSeconds?: number | null;
};

export type SelectedPullRequestChecksCoverage = {
  completeness: SelectedPullRequestChecksCompleteness;
  reasons: readonly SelectedPullRequestChecksPartialReason[];
  interruption?: SelectedPullRequestChecksInterruption;
};

export type SelectedPullRequestChecksEvidence = {
  identity: SelectedPullRequestIdentity;
  revision: Pick<SelectedPullRequestRevision, "headSha">;
  checks: readonly SelectedPullRequestCheck[];
  counts: SelectedPullRequestChecksCounts;
  pagination: SelectedPullRequestChecksPagination;
  history: SelectedPullRequestChecksHistory;
  coverage: SelectedPullRequestChecksCoverage;
};

export type SelectedPullRequestChecksEvidenceResult =
  | {
      status: typeof SelectedPullRequestEvidenceAvailability.Available;
      value: SelectedPullRequestChecksEvidence;
    }
  | {
      status: typeof SelectedPullRequestEvidenceAvailability.Unavailable;
      reason: SelectedPullRequestEvidenceUnavailableReason;
      retryAfterSeconds?: number | null;
    };
