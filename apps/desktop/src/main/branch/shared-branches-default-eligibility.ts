import {
  BranchCloudHydrationStatus,
  decodeBranchId,
  encodeBranchId,
} from "@repo/api/src/types/branch";
import { RepositoryDefaultReason } from "@repo/api/src/types/repository-default-identity";
import {
  type BranchDefaultEligibilityDiagnostic,
  BranchDefaultEligibilityUnavailableError,
  createBranchDefaultEligibilityDiagnostic,
} from "./branch-default-eligibility-diagnostic.js";

export type BranchDefaultEligibilityCandidateRow = {
  repoFullName: string | null;
  branchName: string;
  hasLocalPublication?: boolean;
};

export type BranchDefaultEligibilitySnapshot = {
  eligibleBranchIds: ReadonlySet<string>;
  denominatorEligibleBranchIds: ReadonlySet<string>;
  authoritative: boolean;
  coverageComplete: boolean;
  pullRequestCoverageComplete: boolean;
  diagnostic?: BranchDefaultEligibilityDiagnostic;
};

export function resolveBranchProductEligibilitySnapshot(
  rows: readonly BranchDefaultEligibilityCandidateRow[]
): BranchDefaultEligibilitySnapshot {
  const candidates = uniqueCandidates(rows);
  if (candidates.length === 0) {
    return {
      eligibleBranchIds: new Set(),
      denominatorEligibleBranchIds: new Set(),
      authoritative: true,
      coverageComplete: true,
      pullRequestCoverageComplete: true,
    };
  }
  const eligibleBranchIds = new Set<string>();
  for (const row of candidates) {
    if (row.hasLocalPublication === true) {
      eligibleBranchIds.add(branchId(row.repoFullName, row.branchName));
    }
  }
  return {
    eligibleBranchIds,
    denominatorEligibleBranchIds: new Set(eligibleBranchIds),
    authoritative: false,
    coverageComplete: false,
    pullRequestCoverageComplete: false,
    diagnostic: NO_AUTHORITY_DIAGNOSTIC,
  };
}

export function filterEligibleBranchRows<
  Row extends BranchDefaultEligibilityCandidateRow,
>(rows: readonly Row[], snapshot: BranchDefaultEligibilitySnapshot): Row[] {
  return rows.filter((row) =>
    snapshot.eligibleBranchIds.has(branchId(row.repoFullName, row.branchName))
  );
}

export function assertBranchDefaultEligibilityCoverageComplete(
  snapshot: BranchDefaultEligibilitySnapshot
): void {
  if (!snapshot.coverageComplete) {
    throw new BranchDefaultEligibilityUnavailableError(
      snapshot.diagnostic ?? NO_AUTHORITY_DIAGNOSTIC
    );
  }
}

export function isEligibilityCoverageCompleteForCohort(
  snapshot: BranchDefaultEligibilitySnapshot
): boolean {
  return snapshot.authoritative && snapshot.coverageComplete;
}

export function eligibleBranchKeys(
  rows: readonly BranchDefaultEligibilityCandidateRow[],
  snapshot: BranchDefaultEligibilitySnapshot
): BranchDefaultEligibilityCandidateRow[] {
  return uniqueCandidates(filterEligibleBranchRows(rows, snapshot));
}

export function denominatorEligibleBranchKeys(
  snapshot: BranchDefaultEligibilitySnapshot
): BranchDefaultEligibilityCandidateRow[] {
  return [...snapshot.denominatorEligibleBranchIds]
    .sort()
    .map((id) => decodeBranchId(id));
}

function uniqueCandidates(
  rows: readonly BranchDefaultEligibilityCandidateRow[]
): BranchDefaultEligibilityCandidateRow[] {
  const byId = new Map<string, BranchDefaultEligibilityCandidateRow>();
  for (const row of rows) {
    const id = branchId(row.repoFullName, row.branchName);
    const current = byId.get(id);
    if (!current) {
      byId.set(id, row);
    } else if (
      current.hasLocalPublication !== true &&
      row.hasLocalPublication === true
    ) {
      byId.set(id, { ...current, hasLocalPublication: true });
    }
  }
  return [...byId.values()].sort((left, right) =>
    branchId(left.repoFullName, left.branchName).localeCompare(
      branchId(right.repoFullName, right.branchName)
    )
  );
}

function branchId(repoFullName: string | null, branchName: string): string {
  return encodeBranchId({ repoFullName, branchName });
}

const NO_AUTHORITY_DIAGNOSTIC = createBranchDefaultEligibilityDiagnostic({
  status: BranchCloudHydrationStatus.NotConnected,
  reasons: [RepositoryDefaultReason.Unknown],
});
