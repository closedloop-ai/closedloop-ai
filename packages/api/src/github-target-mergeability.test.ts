import { describe, expect, it } from "vitest";
import { mapPullRequestNode } from "./github-read-model.ts";
import { GitHubReadModelSource } from "./types/github-read-model.ts";

describe("GraphQL target mergeability projection", () => {
  it("retains actual target ref/SHA and independent open provider verdict", () => {
    const result = mapPullRequestNode(
      {
        id: "provider-node",
        databaseId: 123,
        number: 7,
        url: "https://github.com/acme/repo/pull/7",
        baseRefName: "release/customer",
        baseRefOid: "actual-target-sha",
        headRefOid: "fork-head-sha",
        mergeable: "FUTURE_PROVIDER_STATE",
      },
      GitHubReadModelSource.Provider
    );
    expect(result).toMatchObject({
      baseBranch: "release/customer",
      baseSha: "actual-target-sha",
      headSha: "fork-head-sha",
      targetMergeability: "FUTURE_PROVIDER_STATE",
    });
  });

  it("preserves omission for old provider snapshots", () => {
    const result = mapPullRequestNode(
      {
        id: "provider-node",
        number: 7,
        url: "https://github.com/acme/repo/pull/7",
      },
      GitHubReadModelSource.Provider
    );
    expect(result).not.toHaveProperty("baseSha");
    expect(result).not.toHaveProperty("targetMergeability");
  });
});
