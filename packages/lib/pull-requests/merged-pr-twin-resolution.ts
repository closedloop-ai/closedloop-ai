export type MergedPullRequestTwinRow = {
  githubId?: string | null;
  additions: number | null;
  deletions: number | null;
};

type MergedPullRequestTwinResolution<Row> = {
  values: Row[];
  unidentifiedCount: number;
  unsettledDisagreementCount: number;
};

export function mergedPullRequestLoc(
  row: MergedPullRequestTwinRow
): number | null {
  const additions = finiteCount(row.additions);
  const deletions = finiteCount(row.deletions);
  if (additions === null || deletions === null) {
    return null;
  }
  return additions + deletions;
}

export function resolveMergedPullRequestTwins<
  Row extends MergedPullRequestTwinRow,
>(
  rows: readonly Row[],
  identityOf: (row: Row) => string
): MergedPullRequestTwinResolution<Row> {
  const byIdentity = new Map<string, Row>();
  const unsettledIdentities = new Set<string>();
  let unidentifiedCount = 0;
  for (const row of rows) {
    const identity = identityOf(row);
    if (!identity) {
      unidentifiedCount += 1;
      continue;
    }
    const incumbent = byIdentity.get(identity);
    if (!incumbent) {
      byIdentity.set(identity, row);
      continue;
    }
    const verdict = compareTwins(incumbent, row);
    if (verdict.unsettled) {
      unsettledIdentities.add(identity);
    }
    if (verdict.candidateWins) {
      byIdentity.set(identity, row);
    }
  }
  return {
    values: [...byIdentity.values()],
    unidentifiedCount,
    unsettledDisagreementCount: unsettledIdentities.size,
  };
}

type MergedPullRequestTwinVerdict = {
  candidateWins: boolean;
  unsettled: boolean;
};

function compareTwins(
  incumbent: MergedPullRequestTwinRow,
  candidate: MergedPullRequestTwinRow
): MergedPullRequestTwinVerdict {
  const incumbentLoc = mergedPullRequestLoc(incumbent);
  const candidateLoc = mergedPullRequestLoc(candidate);
  if (incumbentLoc === null) {
    return { candidateWins: candidateLoc !== null, unsettled: false };
  }
  if (candidateLoc === null || candidateLoc === incumbentLoc) {
    return { candidateWins: false, unsettled: false };
  }
  if (Boolean(candidate.githubId) !== Boolean(incumbent.githubId)) {
    return { candidateWins: Boolean(candidate.githubId), unsettled: false };
  }
  return { candidateWins: false, unsettled: true };
}

function finiteCount(value: number | null | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? value
    : null;
}
