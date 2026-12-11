import { branchPrototypeReviewFixture } from "@repo/app/branches/components/prototype-preview/components/branch-list-fixtures";
import type { BranchRow } from "@repo/app/branches/components/prototype-preview/mock";

export function findWebMasterBranch(
  routeKey: string | null | undefined
): BranchRow | undefined {
  if (!routeKey) {
    return undefined;
  }
  return branchPrototypeReviewFixture.rows.find(
    (row) => row.id === routeKey || row.branchName === routeKey
  );
}
