import {
  BranchParticipationKind,
  type BranchRow,
} from "@repo/api/src/types/branch";

export function branchSessionCount(
  row: BranchRow,
  projection: NonNullable<BranchRow["canonicalProjection"]> | undefined
): number {
  const canonicalCount = projection?.common.membership.qualifyingSessionCount;
  if (
    canonicalCount !== undefined &&
    Number.isSafeInteger(canonicalCount) &&
    canonicalCount >= 0
  ) {
    return canonicalCount;
  }
  const describedCount =
    projection?.common.membership.sessions?.filter(
      (session) =>
        session.participation !== BranchParticipationKind.Reviewed &&
        Boolean(session.artifactId?.trim())
    ).length ?? 0;
  return Math.max(row.sessionIds.length, describedCount);
}
