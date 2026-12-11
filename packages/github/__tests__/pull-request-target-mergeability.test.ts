import type { Octokit } from "@octokit/rest";
import { describe, expect, it, vi } from "vitest";
import { GitHubProviderResultStatus } from "../provider-result";
import { getSinglePullRequestWithProviderResult } from "../pull-request-rest";
import {
  GitHubTargetMergeability,
  normalizeGitHubTargetMergeability,
} from "../pull-request-target-mergeability";

describe("target mergeability provider boundary", () => {
  it.each([
    [true, GitHubTargetMergeability.Clean],
    [false, GitHubTargetMergeability.Conflicting],
    [GitHubTargetMergeability.Clean, GitHubTargetMergeability.Clean],
    [
      GitHubTargetMergeability.Conflicting,
      GitHubTargetMergeability.Conflicting,
    ],
    [null, GitHubTargetMergeability.Unknown],
    [undefined, GitHubTargetMergeability.Unknown],
    ["FUTURE_PROVIDER_STATE", GitHubTargetMergeability.Unknown],
    [1, GitHubTargetMergeability.Unknown],
    [{}, GitHubTargetMergeability.Unknown],
  ])("normalizes %j without coupling CI state", (input, expected) => {
    expect(normalizeGitHubTargetMergeability(input)).toBe(expected);
  });

  it("preserves actual PR target and conflict verdict through the REST read", async () => {
    const result = await readPullRequest(false);
    expect(result).toMatchObject({
      status: GitHubProviderResultStatus.Success,
      value: {
        baseBranch: "release/customer",
        baseSha: "actual-target-sha",
        headSha: "fork-head-sha",
        targetMergeability: GitHubTargetMergeability.Conflicting,
      },
    });
  });

  it("keeps old omitted observation absent and an inconclusive read unknown", async () => {
    const old = await readPullRequest(undefined);
    expect(old.status).toBe(GitHubProviderResultStatus.Success);
    if (old.status === GitHubProviderResultStatus.Success) {
      expect(old.value).not.toHaveProperty("targetMergeability");
    }
    const unknown = await readPullRequest(null);
    expect(unknown).toMatchObject({
      value: { targetMergeability: GitHubTargetMergeability.Unknown },
    });
  });
});

function readPullRequest(mergeable: boolean | null | undefined) {
  const get = vi.fn().mockResolvedValue({
    data: {
      id: 123,
      number: 7,
      title: "Scoped change",
      html_url: "https://github.com/acme/repo/pull/7",
      state: "open",
      head: { ref: "fork-feature", sha: "fork-head-sha", repo: null },
      base: { ref: "release/customer", sha: "actual-target-sha" },
      ...(mergeable === undefined ? {} : { mergeable }),
      user: null,
    },
  });
  const octokit = { rest: { pulls: { get } } } as unknown as Octokit;
  return getSinglePullRequestWithProviderResult(octokit, "acme", "repo", 7);
}
