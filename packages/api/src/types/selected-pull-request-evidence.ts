export const SelectedPullRequestEvidenceAvailability = {
  Available: "available",
  Unavailable: "unavailable",
} as const;
export type SelectedPullRequestEvidenceAvailability =
  (typeof SelectedPullRequestEvidenceAvailability)[keyof typeof SelectedPullRequestEvidenceAvailability];

export const SelectedPullRequestEvidenceUnavailableReason = {
  CredentialInsufficientScope: "credential_insufficient_scope",
  CredentialUnauthorized: "credential_unauthorized",
  MalformedRequest: "malformed_request",
  MalformedResponse: "malformed_response",
  MissingImmutableRevision: "missing_immutable_revision",
  ProviderFailure: "provider_failure",
  ProviderRateLimited: "provider_rate_limited",
  ProviderTimedOut: "provider_timed_out",
  ProviderUnavailable: "provider_unavailable",
  PullRequestMissingOrInaccessible: "pull_request_missing_or_inaccessible",
  SelectedRevisionMissingOrInaccessible:
    "selected_revision_missing_or_inaccessible",
  StaleRevision: "stale_revision",
} as const;
export type SelectedPullRequestEvidenceUnavailableReason =
  (typeof SelectedPullRequestEvidenceUnavailableReason)[keyof typeof SelectedPullRequestEvidenceUnavailableReason];

export const SelectedPullRequestFileCompleteness = {
  Complete: "complete",
  Partial: "partial",
} as const;
export type SelectedPullRequestFileCompleteness =
  (typeof SelectedPullRequestFileCompleteness)[keyof typeof SelectedPullRequestFileCompleteness];

export const SelectedPullRequestFilePartialReason = {
  CountMismatch: "count_mismatch",
  MalformedFile: "malformed_file",
  ProviderCapped: "provider_capped",
} as const;
export type SelectedPullRequestFilePartialReason =
  (typeof SelectedPullRequestFilePartialReason)[keyof typeof SelectedPullRequestFilePartialReason];

export const SelectedPullRequestFileStatus = {
  Added: "added",
  Changed: "changed",
  Copied: "copied",
  Modified: "modified",
  Removed: "removed",
  Renamed: "renamed",
  Unchanged: "unchanged",
  Unknown: "unknown",
} as const;
export type SelectedPullRequestFileStatus =
  (typeof SelectedPullRequestFileStatus)[keyof typeof SelectedPullRequestFileStatus];

export const SelectedPullRequestPatchAvailability = {
  Available: "patch_available",
  Omitted: "patch_omitted",
} as const;
export type SelectedPullRequestPatchAvailability =
  (typeof SelectedPullRequestPatchAvailability)[keyof typeof SelectedPullRequestPatchAvailability];

export const SelectedPullRequestPatchOmissionReason = {
  ProviderOmitted: "provider_omitted",
} as const;
export type SelectedPullRequestPatchOmissionReason =
  (typeof SelectedPullRequestPatchOmissionReason)[keyof typeof SelectedPullRequestPatchOmissionReason];

export const SelectedPullRequestContentReferenceAvailability = {
  Available: "reference_available",
  NotApplicable: "not_applicable",
} as const;
export type SelectedPullRequestContentReferenceAvailability =
  (typeof SelectedPullRequestContentReferenceAvailability)[keyof typeof SelectedPullRequestContentReferenceAvailability];

export const SelectedPullRequestContentNotApplicableReason = {
  AddedFile: "added_file",
  RemovedFile: "removed_file",
} as const;
export type SelectedPullRequestContentNotApplicableReason =
  (typeof SelectedPullRequestContentNotApplicableReason)[keyof typeof SelectedPullRequestContentNotApplicableReason];

export const SelectedPullRequestContentAvailability = {
  Available: "content_available",
  NotApplicable: "not_applicable",
  Unavailable: "content_unavailable",
} as const;
export type SelectedPullRequestContentAvailability =
  (typeof SelectedPullRequestContentAvailability)[keyof typeof SelectedPullRequestContentAvailability];

export const SelectedPullRequestContentClassification = {
  Binary: "binary",
  Text: "text",
  Unknown: "unknown",
} as const;
export type SelectedPullRequestContentClassification =
  (typeof SelectedPullRequestContentClassification)[keyof typeof SelectedPullRequestContentClassification];

export const SelectedPullRequestContentUnavailableReason = {
  BinaryContent: "binary_content",
  ContentClassificationUnknown: "content_classification_unknown",
  ContentTooLarge: "content_too_large",
  CredentialInsufficientScope: "credential_insufficient_scope",
  CredentialUnauthorized: "credential_unauthorized",
  FileNotInPullRequest: "file_not_in_pull_request",
  FileMembershipIncomplete: "file_membership_incomplete",
  MalformedRequest: "malformed_request",
  MissingContent: "missing_content",
  NotAFile: "not_a_file",
  ProviderFailure: "provider_failure",
  ProviderRateLimited: "provider_rate_limited",
  ProviderUnavailable: "provider_unavailable",
  UnsupportedEncoding: "unsupported_encoding",
} as const;
export type SelectedPullRequestContentUnavailableReason =
  (typeof SelectedPullRequestContentUnavailableReason)[keyof typeof SelectedPullRequestContentUnavailableReason];

export type SelectedPullRequestOrdinaryContentUnavailableReason = Exclude<
  SelectedPullRequestContentUnavailableReason,
  | typeof SelectedPullRequestContentUnavailableReason.BinaryContent
  | typeof SelectedPullRequestContentUnavailableReason.ContentClassificationUnknown
>;

export const SelectedPullRequestFileContentEvidenceAvailability = {
  Available: "available",
  Unavailable: "unavailable",
} as const;
export type SelectedPullRequestFileContentEvidenceAvailability =
  (typeof SelectedPullRequestFileContentEvidenceAvailability)[keyof typeof SelectedPullRequestFileContentEvidenceAvailability];

export type SelectedPullRequestIdentity = {
  githubId: string;
  repositoryFullName: string;
  number: number;
  url: string;
};

export type SelectedPullRequestRevision = {
  baseSha: string;
  headSha: string;
};

export type SelectedPullRequestContentReference =
  | {
      availability: typeof SelectedPullRequestContentReferenceAvailability.Available;
      path: string;
      ref: string;
    }
  | {
      availability: typeof SelectedPullRequestContentReferenceAvailability.NotApplicable;
      reason: SelectedPullRequestContentNotApplicableReason;
    };

export type SelectedPullRequestPatchEvidence =
  | {
      availability: typeof SelectedPullRequestPatchAvailability.Available;
      patch: string;
    }
  | {
      availability: typeof SelectedPullRequestPatchAvailability.Omitted;
      reason: SelectedPullRequestPatchOmissionReason;
    };

export type SelectedPullRequestFile = {
  path: string;
  previousPath?: string;
  providerStatus: string;
  status: SelectedPullRequestFileStatus;
  additions: number | null;
  deletions: number | null;
  changes: number | null;
  patch: SelectedPullRequestPatchEvidence;
  baseContent: SelectedPullRequestContentReference;
  headContent: SelectedPullRequestContentReference;
};

export type SelectedPullRequestFilePagination = {
  pageSize: number;
  pagesFetched: number;
  providerMaximum: number;
  reachedProviderMaximum: boolean;
};

export type SelectedPullRequestFileCounts = {
  expected: number | null;
  providerReturned: number;
  normalizedReturned: number;
};

export type SelectedPullRequestFileCoverage = {
  completeness: SelectedPullRequestFileCompleteness;
  reasons: readonly SelectedPullRequestFilePartialReason[];
};

export type SelectedPullRequestEvidence = {
  identity: SelectedPullRequestIdentity;
  revision: SelectedPullRequestRevision;
  files: readonly SelectedPullRequestFile[];
  counts: SelectedPullRequestFileCounts;
  pagination: SelectedPullRequestFilePagination;
  coverage: SelectedPullRequestFileCoverage;
};

export type SelectedPullRequestEvidenceResult =
  | {
      status: typeof SelectedPullRequestEvidenceAvailability.Available;
      value: SelectedPullRequestEvidence;
    }
  | {
      status: typeof SelectedPullRequestEvidenceAvailability.Unavailable;
      reason: SelectedPullRequestEvidenceUnavailableReason;
      retryAfterSeconds?: number | null;
    };

export type SelectedPullRequestContentResult =
  | {
      availability: typeof SelectedPullRequestContentAvailability.Available;
      content: string;
      classification?: typeof SelectedPullRequestContentClassification.Text;
    }
  | {
      availability: typeof SelectedPullRequestContentAvailability.NotApplicable;
      reason: SelectedPullRequestContentNotApplicableReason;
    }
  | {
      availability: typeof SelectedPullRequestContentAvailability.Unavailable;
      classification: typeof SelectedPullRequestContentClassification.Binary;
      reason: typeof SelectedPullRequestContentUnavailableReason.BinaryContent;
    }
  | {
      availability: typeof SelectedPullRequestContentAvailability.Unavailable;
      classification: typeof SelectedPullRequestContentClassification.Unknown;
      reason: typeof SelectedPullRequestContentUnavailableReason.ContentClassificationUnknown;
    }
  | {
      availability: typeof SelectedPullRequestContentAvailability.Unavailable;
      reason: SelectedPullRequestOrdinaryContentUnavailableReason;
      retryAfterSeconds?: number | null;
    };

export type SelectedPullRequestFileContentEvidence = {
  file: SelectedPullRequestFile;
  base: SelectedPullRequestContentResult;
  head: SelectedPullRequestContentResult;
};

export type SelectedPullRequestFileContentEvidenceResult =
  | {
      status: typeof SelectedPullRequestFileContentEvidenceAvailability.Available;
      value: SelectedPullRequestFileContentEvidence;
    }
  | {
      status: typeof SelectedPullRequestFileContentEvidenceAvailability.Unavailable;
      reason: SelectedPullRequestOrdinaryContentUnavailableReason;
    };
