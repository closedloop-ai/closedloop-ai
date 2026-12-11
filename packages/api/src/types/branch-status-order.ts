import { artifactStatusLabelRankOrNull } from "./artifact-status-label-order.ts";
import { BRANCH_STATUS_MAPPING } from "./artifact-status-mapping.ts";
import { artifactStatusRootRank } from "./artifact-status-rank.ts";
import { BranchStatus } from "./branch.ts";

export const BRANCH_STATUS_SORT_ORDER: readonly string[] =
  Object.values(BranchStatus);

export const BRANCH_STATUS_ROOT_FIRST_ORDER: readonly string[] = Object.freeze(
  [...Object.values(BranchStatus)].sort(
    (left, right) =>
      artifactStatusRootRank(BRANCH_STATUS_MAPPING[left].root) -
      artifactStatusRootRank(BRANCH_STATUS_MAPPING[right].root)
  )
);

export const BranchStatusOrderingName = {
  Vocabulary: "vocabulary",
  RootFirst: "root_first",
} as const;
export type BranchStatusOrderingName =
  (typeof BranchStatusOrderingName)[keyof typeof BranchStatusOrderingName];

export type BranchStatusOrdering = Readonly<{
  name: BranchStatusOrderingName;
  order: readonly string[];
  rank: (status: string | null | undefined) => number | null;
}>;

export const DEFAULT_BRANCH_STATUS_ORDERING: BranchStatusOrdering =
  Object.freeze({
    name: BranchStatusOrderingName.Vocabulary,
    order: BRANCH_STATUS_SORT_ORDER,
    rank: branchStatusLabelRank,
  });

export const ROOT_FIRST_BRANCH_STATUS_ORDERING: BranchStatusOrdering =
  Object.freeze({
    name: BranchStatusOrderingName.RootFirst,
    order: BRANCH_STATUS_ROOT_FIRST_ORDER,
    rank: branchStatusLabelRank,
  });

export function branchStatusOrderingFor(
  rootFirstEnabled: boolean
): BranchStatusOrdering {
  return rootFirstEnabled
    ? ROOT_FIRST_BRANCH_STATUS_ORDERING
    : DEFAULT_BRANCH_STATUS_ORDERING;
}

export function branchStatusLabelRank(
  status: string | null | undefined
): number | null {
  if (!(status && Object.hasOwn(BRANCH_STATUS_MAPPING, status))) {
    return null;
  }
  return artifactStatusLabelRankOrNull(
    BRANCH_STATUS_MAPPING[status as BranchStatus]
  );
}
