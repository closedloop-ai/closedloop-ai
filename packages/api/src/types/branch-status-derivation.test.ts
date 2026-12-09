import { describe, expect, it } from "vitest";
import { BranchStatus } from "./branch.ts";
import { BranchMergedState } from "./branch-merged-state.ts";
import { toBranchStatus } from "./branch-status-derivation.ts";
import { GitHubPRState } from "./github-status.ts";

describe("toBranchStatus", () => {
  it("ISS-14584: a branch with no PR evidence is Draft on every surface", () => {
    expect(toBranchStatus(null, null, false, BranchMergedState.Unknown)).toBe(
      "draft"
    );
    expect(
      toBranchStatus(
        GitHubPRState.Open,
        null,
        false,
        BranchMergedState.NotMerged
      )
    ).toBe("draft");
  });

  it("ISS-14584: a stored-closed branch with no PR stays Closed", () => {
    expect(
      toBranchStatus(
        GitHubPRState.Closed,
        null,
        false,
        BranchMergedState.NotMerged
      )
    ).toBe(BranchStatus.Closed);
  });

  it("ISS-9664: a closed DRAFT PR is Draft, not Closed", () => {
    expect(
      toBranchStatus(
        GitHubPRState.Closed,
        GitHubPRState.Closed,
        true,
        BranchMergedState.NotMerged
      )
    ).toBe("draft");
  });

  it("FEA-4333: merge evidence wins over a stale isDraft flag (merged draft → Merged, not Draft)", () => {
    expect(
      toBranchStatus(
        GitHubPRState.Merged,
        GitHubPRState.Open,
        true,
        BranchMergedState.Merged
      )
    ).toBe(BranchStatus.Merged);
  });

  it("a genuine draft with no merge evidence is Draft", () => {
    expect(
      toBranchStatus(
        GitHubPRState.Open,
        GitHubPRState.Open,
        true,
        BranchMergedState.NotMerged
      )
    ).toBe(BranchStatus.Draft);
  });

  it("a closed-unmerged PR is Closed", () => {
    expect(
      toBranchStatus(
        GitHubPRState.Closed,
        GitHubPRState.Closed,
        false,
        BranchMergedState.NotMerged
      )
    ).toBe(BranchStatus.Closed);
  });

  it("an open non-draft PR with no terminal evidence is Open", () => {
    expect(
      toBranchStatus(
        GitHubPRState.Open,
        GitHubPRState.Open,
        false,
        BranchMergedState.Unknown
      )
    ).toBe(BranchStatus.Open);
  });
});
