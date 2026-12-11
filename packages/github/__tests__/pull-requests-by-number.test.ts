import type { Octokit } from "@octokit/rest";
import { log } from "@repo/observability/log";
import { describe, expect, it, vi } from "vitest";
import { GitHubProviderResultStatus } from "../provider-result";
import { queryPullRequestsByNumberWithProviderResult } from "../pull-requests-by-number";

vi.mock("@repo/observability/log", () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

const OWNER = "acme";
const REPO = "widgets";

function rateLimitedPartialResponseError() {
  const error = partialResponseError();
  error.errors = [
    {
      type: "RATE_LIMITED",
      path: ["repository", "pr_999999"],
      message: "API rate limit exceeded",
    },
  ];
  return error;
}

function partialResponseError() {
  return Object.assign(new Error("Could not resolve to a PullRequest"), {
    errors: [
      {
        type: "NOT_FOUND",
        path: ["repository", "pr_999999"],
        message:
          "Could not resolve to a PullRequest with the number of 999999.",
      },
    ],
    data: {
      rateLimit: { cost: 1, remaining: 4677, resetAt: "2026-08-26T17:34:40Z" },
      repository: {
        pr_7: {
          id: "PR_7",
          number: 7,
          url: "https://github.com/acme/widgets/pull/7",
          state: "MERGED",
          additions: 377,
          deletions: 14,
          changedFiles: 11,
          updatedAt: "2026-08-01T00:00:00Z",
        },
        pr_999999: null,
      },
    },
  });
}

describe("queryPullRequestsByNumberWithProviderResult", () => {
  it("keeps the pull requests GitHub did resolve when one number is gone", async () => {
    const graphql = vi.fn().mockRejectedValue(partialResponseError());
    const octokit = { graphql } as unknown as Octokit;

    const result = await queryPullRequestsByNumberWithProviderResult(
      octokit,
      OWNER,
      REPO,
      [7, 999_999]
    );

    expect(result.status).toBe(GitHubProviderResultStatus.Success);
    if (result.status === GitHubProviderResultStatus.Success) {
      expect(result.value.pullRequests.map((pr) => pr.number)).toEqual([7]);
      expect(result.value.pullRequests[0]).toMatchObject({
        additions: 377,
        deletions: 14,
        changedFiles: 11,
      });
    }
  });

  it("logs the error count of the envelope it salvaged", async () => {
    vi.mocked(log.warn).mockClear();
    const { data, errors } = partialResponseError();
    const graphql = vi.fn().mockRejectedValue(
      Object.assign(new Error("Could not resolve to a PullRequest"), {
        response: { data: { data, errors } },
      })
    );
    const octokit = { graphql } as unknown as Octokit;

    const result = await queryPullRequestsByNumberWithProviderResult(
      octokit,
      OWNER,
      REPO,
      [7, 999_999]
    );

    expect(result.status).toBe(GitHubProviderResultStatus.Success);
    expect(log.warn).toHaveBeenCalledWith(
      expect.stringContaining("recovered from partial data"),
      expect.objectContaining({ graphqlErrorCount: 1 })
    );
  });

  it("classifies a repo-rooted NOT_FOUND through the production seam", async () => {
    const graphql = vi.fn().mockRejectedValue(
      Object.assign(new Error("Could not resolve to a Repository"), {
        errors: [
          {
            type: "NOT_FOUND",
            path: ["repository"],
            message: "Could not resolve to a Repository with the name.",
          },
        ],
        data: { repository: null },
      })
    );
    const octokit = { graphql } as unknown as Octokit;

    const result = await queryPullRequestsByNumberWithProviderResult(
      octokit,
      OWNER,
      REPO,
      [7]
    );

    expect(result.status).toBe(GitHubProviderResultStatus.ProviderRepoNotFound);
  });

  it("reports a failure when the error carries no data at all", async () => {
    const graphql = vi.fn().mockRejectedValue(new Error("socket hang up"));
    const octokit = { graphql } as unknown as Octokit;

    const result = await queryPullRequestsByNumberWithProviderResult(
      octokit,
      OWNER,
      REPO,
      [7]
    );

    expect(result.status).not.toBe(GitHubProviderResultStatus.Success);
  });

  it("does not reach the provider when there is nothing to heal", async () => {
    const graphql = vi.fn();
    const octokit = { graphql } as unknown as Octokit;

    const result = await queryPullRequestsByNumberWithProviderResult(
      octokit,
      OWNER,
      REPO,
      []
    );

    expect(graphql).not.toHaveBeenCalled();
    expect(result.status).toBe(GitHubProviderResultStatus.Success);
    if (result.status === GitHubProviderResultStatus.Success) {
      expect(result.value.pullRequests).toEqual([]);
    }
  });

  it("asks for every requested number in one round trip", async () => {
    const graphql = vi.fn().mockResolvedValue({
      rateLimit: { cost: 1, remaining: 4999, resetAt: "2026-08-26T08:00:00Z" },
      repository: {},
    });
    const octokit = { graphql } as unknown as Octokit;

    await queryPullRequestsByNumberWithProviderResult(
      octokit,
      OWNER,
      REPO,
      [7, 12, 30]
    );

    expect(graphql).toHaveBeenCalledTimes(1);
    expect(graphql.mock.calls[0][1]).toEqual({ owner: OWNER, repo: REPO });
    const query = graphql.mock.calls[0][0] as string;
    expect(query).toContain("pullRequest(number: 7)");
    expect(query).toContain("pullRequest(number: 12)");
    expect(query).toContain("pullRequest(number: 30)");
  });

  it("reports a rate limit rather than recovering it as partial success", async () => {
    const graphql = vi
      .fn()
      .mockRejectedValue(rateLimitedPartialResponseError());
    const octokit = { graphql } as unknown as Octokit;

    const result = await queryPullRequestsByNumberWithProviderResult(
      octokit,
      OWNER,
      REPO,
      [7, 999_999]
    );

    expect(result.status).toBe(GitHubProviderResultStatus.ProviderRateLimit);
  });
});
