import type { BranchCloudHydrationStatus } from "@repo/api/src/types/branch";
import {
  RepositoryDefaultReason,
  type RepositoryDefaultReason as RepositoryDefaultReasonValue,
} from "@repo/api/src/types/repository-default-identity";

export const BRANCH_DEFAULT_ELIGIBILITY_UNAVAILABLE_MESSAGE =
  "repository default eligibility unavailable";

export type BranchDefaultEligibilityDiagnostic = {
  status: BranchCloudHydrationStatus;
  repositoryDefaultReasons: readonly RepositoryDefaultReasonValue[];
};

export class BranchDefaultEligibilityUnavailableError extends Error {
  readonly name = "BranchDefaultEligibilityUnavailableError";
  readonly diagnostic: BranchDefaultEligibilityDiagnostic;

  constructor(diagnostic: BranchDefaultEligibilityDiagnostic) {
    super(BRANCH_DEFAULT_ELIGIBILITY_UNAVAILABLE_MESSAGE);
    this.diagnostic = diagnostic;
  }
}

export function createBranchDefaultEligibilityDiagnostic(input: {
  status: BranchCloudHydrationStatus;
  reasons: Iterable<RepositoryDefaultReasonValue>;
}): BranchDefaultEligibilityDiagnostic {
  const selected = new Set(input.reasons);
  const repositoryDefaultReasons = Object.values(
    RepositoryDefaultReason
  ).filter((reason) => selected.has(reason));
  return {
    status: input.status,
    repositoryDefaultReasons,
  };
}

export function formatBranchDefaultEligibilityDiagnostic(
  diagnostic: BranchDefaultEligibilityDiagnostic
): string {
  return [
    `status=${diagnostic.status}`,
    `reasons=${diagnostic.repositoryDefaultReasons.join(",") || "none"}`,
  ].join(" ");
}
