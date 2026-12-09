import type { BranchRow } from "@repo/app/branches/lib/branch-row";
import { BranchRowStatus } from "@repo/app/branches/lib/branch-row";

export function branchRow(over: Partial<BranchRow> = {}): BranchRow {
  return {
    id: "id",
    branchName: "agent/x",
    baseBranch: "main",
    repo: "acme/web",
    owner: "Alex",
    status: BranchRowStatus.Open,
    prNumber: null,
    prTitle: null,
    prUrl: null,
    prState: null,
    checksPassed: null,
    checksTotal: null,
    checksStatus: null,
    behind: null,
    ahead: null,
    additions: null,
    deletions: null,
    sessionCount: 0,
    commentCount: null,
    lastActivityLabel: "1h ago",
    ...over,
  };
}
