import { BranchKpiState, BranchStatus } from "@repo/api/src/types/branch";
import { GitHubPRState } from "@repo/api/src/types/github";
import { describe, expect, it } from "vitest";
import { projectBranchAnalytics } from "../src/main/branch/branch-analytics-projection.js";
import { makeBranchRowFixture as makeRow } from "./shared-branches-test-helpers.js";

describe("projectBranchAnalytics — median PR size", () => {
  it("reports median PR size as unavailable when the only merged PR lacks one LOC count", () => {
    const analytics = projectBranchAnalytics([
      makeRow({
        id: "partially-enriched",
        status: BranchStatus.Merged,
        prState: GitHubPRState.Merged,
        additions: null,
        deletions: 5,
      }),
    ]);

    expect(analytics.medianPrSize).toMatchObject({
      state: BranchKpiState.Unavailable,
      value: null,
    });
  });
});
