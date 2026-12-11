import type { BranchRow as WireBranchRow } from "@repo/api/src/types/branch";
import type { BranchRow as RenderBranchRow } from "@repo/app/branches/lib/branch-row";
import { adaptBranchRows } from "@repo/app/branches/lib/branch-row-adapter";

export function adaptAgentComponentBranches(
  branches: readonly WireBranchRow[]
): RenderBranchRow[] {
  return adaptBranchRows(branches as WireBranchRow[]);
}
