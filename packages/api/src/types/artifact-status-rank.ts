import type { DisplayedArtifactStatus } from "./artifact-status.js";
import { DISPLAYED_ARTIFACT_STATUS } from "./artifact-status.ts";

export const ARTIFACT_STATUS_ROOT_RANK: Readonly<
  Record<DisplayedArtifactStatus, number>
> = Object.freeze(
  Object.fromEntries(
    Object.values(DISPLAYED_ARTIFACT_STATUS).map((root, index) => [root, index])
  ) as Record<DisplayedArtifactStatus, number>
);

const UNKNOWN_ROOT_RANK =
  ARTIFACT_STATUS_ROOT_RANK[DISPLAYED_ARTIFACT_STATUS.Unknown];

export function artifactStatusRootRank(
  root: string | null | undefined
): number {
  if (root != null && Object.hasOwn(ARTIFACT_STATUS_ROOT_RANK, root)) {
    return ARTIFACT_STATUS_ROOT_RANK[root as DisplayedArtifactStatus];
  }
  return UNKNOWN_ROOT_RANK;
}

export function artifactStatusRootRankOrNull(
  root: string | null | undefined
): number | null {
  const rank = artifactStatusRootRank(root);
  return rank === UNKNOWN_ROOT_RANK ? null : rank;
}
