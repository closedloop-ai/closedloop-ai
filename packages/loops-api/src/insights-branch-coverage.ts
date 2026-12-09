import type { CategoryBucket } from "./insights";

export function branchCoverageBuckets(
  withPullRequest: number,
  withoutPullRequest: number
): CategoryBucket[] {
  return [
    {
      key: BranchCoverageBucketKey.HasPullRequest,
      label: "Has a pull request",
      value: withPullRequest,
    },
    {
      key: BranchCoverageBucketKey.NoPullRequest,
      label: "No pull request",
      value: withoutPullRequest,
    },
  ];
}

export const BranchCoverageBucketKey = {
  HasPullRequest: "has-pr",
  NoPullRequest: "no-pr",
} as const;
export type BranchCoverageBucketKey =
  (typeof BranchCoverageBucketKey)[keyof typeof BranchCoverageBucketKey];
