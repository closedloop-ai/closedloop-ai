import type { Octokit } from "@octokit/rest";
import { describe, expect, it, vi } from "vitest";
import { GitHubProviderResultStatus } from "../provider-result";
import {
  readPullRequestClosingIssueReferences,
  readPullRequestIssueReferenceWebhook,
} from "../pull-request-issue-references";

function envelope() {
  return {
    node: {
      id: "PR_real",
      number: 12,
      url: "https://github.com/acme/server/pull/12",
      repository: {
        id: "R_real",
        databaseId: "42",
        nameWithOwner: "acme/server",
      },
      closingIssuesReferences: {
        nodes: [
          {
            id: "I_real",
            number: 9,
            url: "https://github.com/acme/client/issues/9",
            repository: {
              id: "R_other",
              databaseId: "43",
              nameWithOwner: "acme/client",
            },
          },
        ],
        pageInfo: { hasNextPage: true, endCursor: "next" },
      },
    },
  };
}
function client(raw: unknown) {
  const graphql = vi.fn().mockResolvedValue(raw);
  return { graphql, octokit: { graphql } as unknown as Octokit };
}

describe("authoritative pull request closing references", () => {
  it("returns actual cross-repository issue IDs and forwards every page cursor", async () => {
    const c = client(envelope());
    const result = await readPullRequestClosingIssueReferences(
      c.octokit,
      "PR_real",
      "previous"
    );
    expect(result).toMatchObject({
      status: GitHubProviderResultStatus.Success,
      value: envelope().node,
    });
    expect(c.graphql).toHaveBeenCalledWith(
      expect.stringContaining("closingIssuesReferences(first:50,after:$after)"),
      { pullRequestId: "PR_real", after: "previous" }
    );
    expect(c.graphql.mock.calls[0][0]).not.toContain("body");
  });
  it("retains full-width repository identities without rounding and accepts safe numeric scalar responses", async () => {
    const raw = envelope();
    raw.node.repository.databaseId = "9007199254740993123";
    const c = client(raw);
    expect(
      await readPullRequestClosingIssueReferences(c.octokit, "PR_real")
    ).toMatchObject({
      status: GitHubProviderResultStatus.Success,
      value: { repository: { databaseId: "9007199254740993123" } },
    });
    expect(c.graphql.mock.calls[0][0]).toContain("databaseId:fullDatabaseId");
    Object.assign(raw.node.repository, { databaseId: 42 });
    expect(
      await readPullRequestClosingIssueReferences(
        client(raw).octokit,
        "PR_real"
      )
    ).toMatchObject({
      status: GitHubProviderResultStatus.Success,
      value: { repository: { databaseId: "42" } },
    });
  });
  it("does not convert unavailable identities or incomplete pagination into a complete empty result", async () => {
    const malformed = [
      { node: null },
      { ...envelope(), node: { ...envelope().node, id: "PR_other" } },
      {
        node: {
          ...envelope().node,
          closingIssuesReferences: {
            nodes: [],
            pageInfo: { hasNextPage: true, endCursor: null },
          },
        },
      },
    ];
    for (const raw of malformed) {
      expect(
        (
          await readPullRequestClosingIssueReferences(
            client(raw).octokit,
            "PR_real"
          )
        ).status
      ).not.toBe(GitHubProviderResultStatus.Success);
    }
  });
  it("rejects issue URL, repository and number mismatches instead of making an inferred ID", async () => {
    for (const replacement of [
      { url: "https://example.com/acme/client/issues/9" },
      { number: 10 },
      {
        repository: {
          id: "R_other",
          databaseId: "43",
          nameWithOwner: "another/repo",
        },
      },
      { id: "" },
    ]) {
      const raw = envelope();
      Object.assign(raw.node.closingIssuesReferences.nodes[0], replacement);
      expect(
        (
          await readPullRequestClosingIssueReferences(
            client(raw).octokit,
            "PR_real"
          )
        ).status
      ).not.toBe(GitHubProviderResultStatus.Success);
    }
  });
  it("retains the provider's durable retry window", async () => {
    const c = client(null);
    c.graphql.mockRejectedValue({
      status: 429,
      response: { headers: { "retry-after": "45" } },
    });
    expect(
      await readPullRequestClosingIssueReferences(c.octokit, "PR_real")
    ).toMatchObject({
      status: GitHubProviderResultStatus.ProviderRateLimit,
      retryAfterSeconds: 45,
    });
  });
});

describe("signed PR webhook hints", () => {
  it("uses only the real PR identity, never issue numbers embedded in its body", () => {
    expect(
      readPullRequestIssueReferenceWebhook({
        installation: { id: 1 },
        repository: { id: 42, full_name: "acme/server" },
        pull_request: {
          node_id: "PR_real",
          html_url: "https://github.com/acme/server/pull/12",
          body: "Closes #999 and other/repo#4",
        },
      })
    ).toEqual({
      installationId: "1",
      githubRepoId: "42",
      pullRequestNodeId: "PR_real",
      pullRequestUrl: "https://github.com/acme/server/pull/12",
    });
  });
  it("refuses malformed, non-GitHub and cross-repository webhook identities", () => {
    for (const raw of [
      {},
      {
        installation: { id: 1 },
        repository: { id: 42, full_name: "another/repo" },
        pull_request: {
          node_id: "PR_real",
          html_url: "https://github.com/acme/server/pull/12",
        },
      },
      {
        installation: { id: 1 },
        repository: { id: 42, full_name: "acme/server" },
        pull_request: {
          node_id: "PR_real",
          html_url: "https://example.com/acme/server/pull/12",
        },
      },
    ]) {
      expect(readPullRequestIssueReferenceWebhook(raw)).toBeNull();
    }
  });
});
