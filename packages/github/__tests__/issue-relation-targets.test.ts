import { GitHubIssueRelationLane } from "@repo/api/src/types/github-issue-sync";
import { describe, expect, it } from "vitest";
import { issueRelationNativeTargets } from "../issue-relation-targets";

describe("source relation native identities", () => {
  it("uses actual PR URLs and deduplicates repeated timeline references", () => {
    const pr = {
      id: "PR1",
      url: "https://github.com/closedloop-ai/closedloop-ai/pull/123",
    };
    expect(
      issueRelationNativeTargets(GitHubIssueRelationLane.Timeline, [
        { source: pr },
        { closer: pr },
      ]).pullRequestUrls
    ).toEqual([pr.url]);
  });
  it("maps exact provider branch and repository identity", () => {
    expect(
      issueRelationNativeTargets(GitHubIssueRelationLane.LinkedBranches, [
        {
          ref: {
            name: "fix/issue",
            repository: { nameWithOwner: "ClosedLoop-AI/ClosedLoop-AI" },
          },
        },
        { ref: null },
      ]).branches
    ).toEqual([
      {
        repositoryFullName: "closedloop-ai/closedloop-ai",
        branchName: "fix/issue",
      },
    ]);
  });
  it("retains commit identity without inventing a native commit Artifact", () => {
    const sha = "a".repeat(40);
    const url = `https://github.com/closedloop-ai/closedloop-ai/commit/${sha}`;
    expect(
      issueRelationNativeTargets(GitHubIssueRelationLane.Timeline, [
        { commit: { oid: sha, url } },
      ]).commits
    ).toEqual([
      { repositoryFullName: "closedloop-ai/closedloop-ai", sha, url },
    ]);
  });
  it("rejects a conflicting commit URL instead of linking a plausible branch", () => {
    expect(() =>
      issueRelationNativeTargets(GitHubIssueRelationLane.Timeline, [
        {
          commit: {
            oid: "a".repeat(40),
            url: `https://github.com/closedloop-ai/closedloop-ai/commit/${"b".repeat(40)}`,
          },
        },
      ])
    ).toThrow("Invalid source commit identity");
  });
});
