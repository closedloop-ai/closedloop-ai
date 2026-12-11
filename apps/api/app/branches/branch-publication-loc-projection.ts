import { normalizeRepoFullName } from "@repo/api/src/types/branch";
import {
  type BranchMetricLocContribution,
  type BranchMetricLocCoverageGap,
  BranchPublicationLocSource,
} from "@repo/lib/branches/branch-publication-loc";
import {
  isOrgMergedPullRequestDetail,
  type OrgMergedPullRequestAdmissionMap,
} from "@/lib/pull-request-population";
import type { CloudCanonicalMetricRow } from "./branch-canonical-metric-projection";
import type { BranchPushLocAtom } from "./branch-push-loc-read";

export function cloudPublicationLocEvidence(
  rows: readonly CloudCanonicalMetricRow[],
  orgMergedPullRequestAdmissionByBranchId: OrgMergedPullRequestAdmissionMap
): {
  contributions: BranchMetricLocContribution[];
  capturedPushContributions: BranchMetricLocContribution[];
  coverageGaps: BranchMetricLocCoverageGap[];
  completeBranchIds: string[];
  incompleteBranchIds: string[];
  coverageComplete: boolean;
} {
  const contributions: BranchMetricLocContribution[] = [];
  const capturedPushContributions: BranchMetricLocContribution[] = [];
  const coverageGaps: BranchMetricLocCoverageGap[] = [];
  const completeBranchIds: string[] = [];
  const incompleteBranchIds: string[] = [];
  for (const row of rows) {
    const repository = branchRepository(row);
    const atoms = row.branch.pushLocAtoms ?? [];
    const admittedPullRequestContributions = verifiedMergedPullRequestLoc(
      row,
      orgMergedPullRequestAdmissionByBranchId
    );
    const pushContributions = capturedPushLoc(row, repository, atoms);
    capturedPushContributions.push(...pushContributions);
    const coveredIdentities = pushedHeadIdentities(repository, atoms);
    const uncoveredPullRequestContributions =
      admittedPullRequestContributions.filter(
        (contribution) =>
          !coveredIdentities.has(contribution.changeIdentity ?? "")
      );
    const pushEvidenceCoversEveryMergedPullRequest =
      uncoveredPullRequestContributions.length === 0;
    contributions.push(
      ...(pushEvidenceCoversEveryMergedPullRequest
        ? pushContributions
        : admittedPullRequestContributions)
    );
    const rowGaps = [
      ...missingMergedPullRequestGaps(
        row,
        orgMergedPullRequestAdmissionByBranchId,
        admittedPullRequestContributions
      ),
      ...pushLocGaps(row, atoms, admittedPullRequestContributions),
      ...uncoveredMergeFallbackGaps(
        row,
        pushContributions,
        pushEvidenceCoversEveryMergedPullRequest
      ),
    ];
    coverageGaps.push(...rowGaps);
    if (rowGaps.length > 0) {
      incompleteBranchIds.push(row.id);
      continue;
    }
    completeBranchIds.push(row.id);
  }
  return {
    contributions,
    capturedPushContributions,
    coverageGaps,
    completeBranchIds,
    incompleteBranchIds,
    coverageComplete: incompleteBranchIds.length === 0,
  };
}

function capturedPushLoc(
  row: CloudCanonicalMetricRow,
  repository: string,
  atoms: readonly BranchPushLocAtom[]
): BranchMetricLocContribution[] {
  return atoms.flatMap((atom) => {
    if (!(validLoc(atom.linesAdded) && validLoc(atom.linesRemoved))) {
      return [];
    }
    return [
      {
        sourceEventId: `push-loc:${atom.sourceEventId}`,
        changeIdentity: pushRangeIdentity(repository, atom),
        branchId: row.id,
        occurredAt: atom.occurredAt.toISOString(),
        additions: atom.linesAdded,
        deletions: atom.linesRemoved,
        source: BranchPublicationLocSource.SuccessfulPush,
      },
    ];
  });
}

function pushLocGaps(
  row: CloudCanonicalMetricRow,
  atoms: readonly BranchPushLocAtom[],
  pullRequestContributions: readonly BranchMetricLocContribution[]
): BranchMetricLocCoverageGap[] {
  const gaps: BranchMetricLocCoverageGap[] = atoms.flatMap((atom) =>
    validLoc(atom.linesAdded) && validLoc(atom.linesRemoved)
      ? []
      : [
          {
            sourceEventId: `push-loc:${atom.sourceEventId}`,
            occurredAt: atom.occurredAt.toISOString(),
          },
        ]
  );
  for (const atom of row.branch.unusablePushLocAtoms ?? []) {
    gaps.push({
      sourceEventId: `push-loc:${atom.sourceEventId}`,
      occurredAt: atom.occurredAt.toISOString(),
    });
  }
  if (row.branch.pushLocEvidenceTruncated) {
    gaps.push({
      sourceEventId: `push-loc-truncated:${row.id}`,
      occurredAt: null,
    });
  }
  const preCaptureGap = preCapturePushGap(row, atoms);
  if (preCaptureGap) {
    gaps.push(preCaptureGap);
  }
  const uncapturedGap = uncapturedPushGap(row, atoms, pullRequestContributions);
  if (uncapturedGap) {
    gaps.push(uncapturedGap);
  }
  return gaps;
}

function preCapturePushGap(
  row: CloudCanonicalMetricRow,
  atoms: readonly BranchPushLocAtom[]
): BranchMetricLocCoverageGap | null {
  const firstPushedAt = row.branch.firstPushedAt;
  const capturedAt = [
    ...atoms.map((atom) => atom.occurredAt),
    ...(row.branch.unusablePushLocAtoms ?? []).map((atom) => atom.occurredAt),
  ];
  if (capturedAt.length === 0 || firstPushedAt === null) {
    return null;
  }
  const earliestPushedAt = capturedAt.reduce(
    (oldest, occurredAt) => Math.min(oldest, occurredAt.getTime()),
    Number.POSITIVE_INFINITY
  );
  if (earliestPushedAt <= firstPushedAt.getTime()) {
    return null;
  }
  return {
    sourceEventId: `push-loc-pre-capture:${row.id}`,
    occurredAt: firstPushedAt.toISOString(),
    affectsUntil: new Date(earliestPushedAt).toISOString(),
  };
}

function uncapturedPushGap(
  row: CloudCanonicalMetricRow,
  atoms: readonly BranchPushLocAtom[],
  pullRequestContributions: readonly BranchMetricLocContribution[]
): BranchMetricLocCoverageGap | null {
  if (
    atoms.length > 0 ||
    (row.branch.unusablePushLocAtoms ?? []).length > 0 ||
    row.branch.firstPushedAt === null
  ) {
    return null;
  }
  const currentChangeIdentity = row.branch.headSha
    ? `${branchRepository(row)}:${row.branch.headSha.toLowerCase()}`
    : null;
  if (
    currentChangeIdentity &&
    pullRequestContributions.some(
      (candidate) => candidate.changeIdentity === currentChangeIdentity
    )
  ) {
    return null;
  }
  return { sourceEventId: `successful-push:${row.id}`, occurredAt: null };
}

function missingMergedPullRequestGaps(
  row: CloudCanonicalMetricRow,
  orgMergedPullRequestAdmissionByBranchId: OrgMergedPullRequestAdmissionMap,
  pullRequestContributions: readonly BranchMetricLocContribution[]
): BranchMetricLocCoverageGap[] {
  return row.pullRequestDetails.flatMap((pullRequest) => {
    const mergedAt = pullRequest.mergedAt;
    return isAdmittedOrgMergedPullRequest(
      row,
      pullRequest,
      orgMergedPullRequestAdmissionByBranchId
    ) &&
      mergedAt !== null &&
      !pullRequestContributions.some(
        (contribution) =>
          contribution.sourceEventId === `merged-pr:${pullRequest.id}`
      )
      ? [
          {
            sourceEventId: `merged-pr:${pullRequest.id}`,
            occurredAt: mergedAt.toISOString(),
          },
        ]
      : [];
  });
}

function verifiedMergedPullRequestLoc(
  row: CloudCanonicalMetricRow,
  orgMergedPullRequestAdmissionByBranchId: OrgMergedPullRequestAdmissionMap
): BranchMetricLocContribution[] {
  const branchRepositoryFullName = branchRepository(row);
  return row.pullRequestDetails.flatMap((pullRequest) => {
    const mergedAt = pullRequest.mergedAt;
    const headRepository = normalizeRepoFullName(
      pullRequest.headRepositoryFullName ?? ""
    );
    if (
      !isAdmittedOrgMergedPullRequest(
        row,
        pullRequest,
        orgMergedPullRequestAdmissionByBranchId
      ) ||
      mergedAt === null ||
      pullRequest.headRefOid === null ||
      !SHA_PATTERN.test(pullRequest.headRefOid) ||
      pullRequest.headRefName !== row.branch.branchName ||
      headRepository !== branchRepositoryFullName ||
      !validLoc(pullRequest.additions) ||
      !validLoc(pullRequest.deletions)
    ) {
      return [];
    }
    return [
      {
        sourceEventId: `merged-pr:${pullRequest.id}`,
        changeIdentity: `${branchRepositoryFullName}:${pullRequest.headRefOid.toLowerCase()}`,
        branchId: row.id,
        occurredAt: mergedAt.toISOString(),
        additions: pullRequest.additions,
        deletions: pullRequest.deletions,
        source: BranchPublicationLocSource.MergedPullRequest,
      },
    ];
  });
}

function isAdmittedOrgMergedPullRequest(
  row: CloudCanonicalMetricRow,
  pullRequest: CloudCanonicalMetricRow["pullRequestDetails"][number],
  orgMergedPullRequestAdmissionByBranchId: OrgMergedPullRequestAdmissionMap
): boolean {
  return isOrgMergedPullRequestDetail(
    {
      ...pullRequest,
      repositoryFullName: pullRequest.repositoryFullName ?? null,
      repository: pullRequest.repository ?? null,
      branchArtifact: branchAdmissionSource(row),
    },
    orgMergedPullRequestAdmissionByBranchId
  );
}

function branchRepository(row: CloudCanonicalMetricRow): string {
  return normalizeRepoFullName(
    row.branch.repository?.fullName ?? row.branch.repositoryFullName ?? ""
  );
}

function pushRangeIdentity(
  repository: string,
  atom: Pick<BranchPushLocAtom, "beforeSha" | "afterSha">
): string {
  return `${repository}:${atom.beforeSha.toLowerCase()}..${atom.afterSha.toLowerCase()}`;
}

function pushedHeadIdentities(
  repository: string,
  atoms: readonly BranchPushLocAtom[]
): Set<string> {
  return new Set(
    atoms.map((atom) => `${repository}:${atom.afterSha.toLowerCase()}`)
  );
}

function validLoc(value: number | null): value is number {
  return (
    value !== null &&
    Number.isFinite(value) &&
    Number.isInteger(value) &&
    value >= 0
  );
}

const SHA_PATTERN = /^[0-9a-f]{40}$/i;

function branchAdmissionSource(row: CloudCanonicalMetricRow): {
  id: string;
  _count: { pullRequestDetails: number };
} {
  return {
    id: row.id,
    _count: row._count,
  };
}

function uncoveredMergeFallbackGaps(
  row: CloudCanonicalMetricRow,
  pushContributions: readonly BranchMetricLocContribution[],
  pushEvidenceCoversEveryMergedPullRequest: boolean
): BranchMetricLocCoverageGap[] {
  if (
    pushEvidenceCoversEveryMergedPullRequest ||
    pushContributions.length === 0
  ) {
    return [];
  }
  return [
    {
      sourceEventId: `push-loc-uncovered-merge:${row.id}`,
      occurredAt: null,
    },
  ];
}
