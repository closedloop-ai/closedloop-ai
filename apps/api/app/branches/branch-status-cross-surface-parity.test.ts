import {
  BRANCH_STATUS_PARITY_CASES,
  BranchStatusEvidence,
  type BranchStatusParityCase,
} from "@repo/api/src/branch-status-parity.test-fixtures";
import { GitHubPRState } from "@repo/api/src/types/github";
import { describe, expect, it } from "vitest";
import { statusForSelectedCloudPullRequest } from "./branch-associated-pull-request-projection";

describe("branch status parity (cloud producer)", () => {
  for (const parityCase of BRANCH_STATUS_PARITY_CASES) {
    it(parityCase.name, () => {
      expect(
        statusForSelectedCloudPullRequest(
          GitHubPRState.Open,
          selectedCloudCandidate(parityCase)
        )
      ).toBe(parityCase.expected);
    });
  }
});

function selectedCloudCandidate(parityCase: BranchStatusParityCase) {
  if (parityCase.evidence === BranchStatusEvidence.None) {
    return null;
  }
  return {
    ...(parityCase.evidence === BranchStatusEvidence.Unobserved
      ? { lifecycleObserved: false }
      : {}),
    source: {
      prState: parityCase.prState ?? GitHubPRState.Open,
      isDraft: parityCase.isDraft,
      mergedAt: null,
    },
  };
}
