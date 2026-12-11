export const BranchPublicationLocSource = {
  SuccessfulPush: "successful_push",
  MergedPullRequest: "merged_pull_request",
} as const;
export type BranchPublicationLocSource =
  (typeof BranchPublicationLocSource)[keyof typeof BranchPublicationLocSource];

export type BranchMetricLocContribution = {
  sourceEventId: string;
  changeIdentity?: string;
  branchId: string;
  occurredAt: string | null;
  additions: number | null;
  deletions: number | null;
  source?: BranchPublicationLocSource;
};

export type BranchMetricLocCoverageGap = {
  sourceEventId: string;
  occurredAt: string | null;
  affectsUntil?: string | null;
};

export type ReconciledBranchPublicationLoc = {
  values: ReconciledBranchPublicationLocContribution[];
  conflicted: boolean;
  malformed: boolean;
};

export type ReconciledBranchPublicationLocContribution = {
  changeIdentity: string;
  branchId: string;
  occurredAt: string | null;
  additions: number;
  deletions: number;
};

export function reconcileBranchPublicationLoc(
  contributions: readonly BranchMetricLocContribution[]
): ReconciledBranchPublicationLoc {
  const byChange = new Map<
    string,
    ReconciledBranchPublicationLocContribution
  >();
  const conflictedChanges = new Set<string>();
  let conflicted = false;
  let malformed = false;

  for (const contribution of contributions) {
    const normalized = normalizeContribution(contribution);
    if (!normalized) {
      malformed = true;
      continue;
    }
    if (conflictedChanges.has(normalized.changeIdentity)) {
      continue;
    }
    const existing = byChange.get(normalized.changeIdentity);
    if (!existing) {
      byChange.set(normalized.changeIdentity, normalized);
      continue;
    }
    if (!sameChange(existing, normalized)) {
      conflicted = true;
      conflictedChanges.add(normalized.changeIdentity);
      byChange.delete(normalized.changeIdentity);
      continue;
    }
    const occurrence = earliestOccurrence(
      existing.occurredAt,
      normalized.occurredAt
    );
    if (occurrence.malformed) {
      malformed = true;
    }
    existing.occurredAt = occurrence.value;
  }

  return {
    values: [...byChange.values()].sort((left, right) =>
      left.changeIdentity.localeCompare(right.changeIdentity)
    ),
    conflicted,
    malformed,
  };
}

export function sumBranchPublicationLoc(
  values: readonly ReconciledBranchPublicationLocContribution[]
): number {
  let total = 0;
  for (const value of values) {
    total += value.additions + value.deletions;
  }
  return total;
}

function normalizeContribution(
  contribution: BranchMetricLocContribution
): ReconciledBranchPublicationLocContribution | null {
  if (
    contribution.sourceEventId.trim().length === 0 ||
    contribution.branchId.trim().length === 0 ||
    !isValidNonnegative(contribution.additions) ||
    !isValidNonnegative(contribution.deletions)
  ) {
    return null;
  }
  return {
    changeIdentity: branchPublicationChangeIdentity(contribution),
    branchId: contribution.branchId,
    occurredAt: contribution.occurredAt,
    additions: contribution.additions,
    deletions: contribution.deletions,
  };
}

function sameChange(
  left: ReconciledBranchPublicationLocContribution,
  right: ReconciledBranchPublicationLocContribution
): boolean {
  return (
    left.branchId === right.branchId &&
    left.additions === right.additions &&
    left.deletions === right.deletions
  );
}

function earliestOccurrence(
  left: string | null,
  right: string | null
): { value: string | null; malformed: boolean } {
  const leftMs = parseTimestamp(left);
  const rightMs = parseTimestamp(right);
  if (leftMs === null && rightMs === null) {
    return { value: null, malformed: left !== null || right !== null };
  }
  if (leftMs === null) {
    return { value: right, malformed: left !== null };
  }
  if (rightMs === null) {
    return { value: left, malformed: right !== null };
  }
  return leftMs <= rightMs
    ? { value: left, malformed: false }
    : { value: right, malformed: false };
}

function parseTimestamp(value: string | null): number | null {
  if (value === null) {
    return null;
  }
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? timestamp : null;
}

function isValidNonnegative(value: number | null): value is number {
  return value !== null && Number.isFinite(value) && value >= 0;
}

export function branchPublicationChangeIdentity(
  contribution: BranchMetricLocContribution
): string {
  return (
    contribution.changeIdentity?.trim() ||
    `${contribution.branchId}:${contribution.sourceEventId}`
  );
}

export function branchPublicationLocIsWellFormed(
  contribution: BranchMetricLocContribution
): boolean {
  return normalizeContribution(contribution) !== null;
}
