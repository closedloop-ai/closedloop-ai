import {
  BranchStatus,
  type BranchRow as WireBranchRow,
} from "@repo/api/src/types/branch";

export function unavailableKpi() {
  return {
    value: null,
    state: "unavailable" as const,
    baseline30d: null,
    deltaPct: null,
  };
}

export function wireRow(overrides: Partial<WireBranchRow> = {}): WireBranchRow {
  return {
    id: "branch-1",
    branchName: "feature/one",
    baseBranch: "main",
    repoFullName: "closedloop-ai/closedloop-ai",
    owner: "Daveth Oakhurst",
    status: BranchStatus.Open,
    prNumber: null,
    prTitle: null,
    prState: null,
    prUrl: null,
    multiPrWarning: false,
    checksStatus: null,
    checksPassed: null,
    checksTotal: null,
    reviewDecision: null,
    ahead: null,
    behind: null,
    additions: 10,
    deletions: 5,
    filesChanged: 1,
    estimatedCostUsd: 3.5,
    lastActivityAt: "2026-08-05T12:00:00.000Z",
    sessionIds: ["session1"],
    ...overrides,
  };
}
