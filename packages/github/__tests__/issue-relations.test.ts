import type { Octokit } from "@octokit/rest";
import { GitHubIssueRelationLane } from "@repo/api/src/types/github-issue-sync";
import { describe, expect, it, vi } from "vitest";
import {
  readIssueRelationsPage,
  setIssueClosingPullRequest,
} from "../issue-relations";
import { GitHubProviderResultStatus } from "../provider-result";

vi.mock("server-only", () => ({}));
function client(value: unknown) {
  const graphql = vi.fn().mockResolvedValue(value);
  return { graphql, octokit: { graphql } as unknown as Octokit };
}

describe("issue relations provider boundary", () => {
  it("retains complete source values and a cursor without truncating the connection", async () => {
    const c = client({
      node: {
        closedByPullRequestsReferences: {
          nodes: [
            { id: "PR_1", number: 5, headRefName: "fix/issue", isDraft: true },
          ],
          pageInfo: { hasNextPage: true, endCursor: "next" },
        },
      },
    });
    const result = await readIssueRelationsPage(
      c.octokit,
      "I_1",
      GitHubIssueRelationLane.ClosingPullRequests,
      "previous"
    );
    expect(result).toMatchObject({
      status: GitHubProviderResultStatus.Success,
      value: {
        nodes: [
          { id: "PR_1", number: 5, headRefName: "fix/issue", isDraft: true },
        ],
        pageInfo: { hasNextPage: true, endCursor: "next" },
      },
    });
    expect(c.graphql).toHaveBeenCalledWith(
      expect.stringContaining("closedByPullRequestsReferences"),
      { issueId: "I_1", after: "previous" }
    );
  });
  it("does not turn missing issue or malformed pagination into an empty successful list", async () => {
    for (const value of [
      { node: null },
      {
        node: {
          linkedBranches: {
            nodes: [],
            pageInfo: { hasNextPage: true, endCursor: null },
          },
        },
      },
    ]) {
      const c = client(value);
      expect(
        (
          await readIssueRelationsPage(
            c.octokit,
            "I_1",
            GitHubIssueRelationLane.LinkedBranches
          )
        ).status
      ).not.toBe(GitHubProviderResultStatus.Success);
    }
  });
  it("passes exact issue and PR identities to add/remove mutations", async () => {
    for (const attached of [true, false]) {
      const mutation = attached
        ? "addCloseIssueReferences"
        : "removeCloseIssueReferences";
      const c = client({
        [mutation]: { issue: { id: "I_1" }, clientMutationId: "operation" },
      });
      expect(
        (
          await setIssueClosingPullRequest(c.octokit, {
            issueId: "I_1",
            pullRequestId: "PR_1",
            attached,
            operationKey: "operation",
          })
        ).status
      ).toBe(GitHubProviderResultStatus.Success);
      expect(c.graphql).toHaveBeenCalledWith(
        expect.stringContaining(mutation),
        {
          input: {
            issueId: "I_1",
            pullRequestIds: ["PR_1"],
            clientMutationId: "operation",
          },
        }
      );
    }
  });
  it("rejects a mutation response for another issue", async () => {
    const c = client({
      addCloseIssueReferences: {
        issue: { id: "I_other" },
        clientMutationId: "operation",
      },
    });
    expect(
      (
        await setIssueClosingPullRequest(c.octokit, {
          issueId: "I_1",
          pullRequestId: "PR_1",
          attached: true,
          operationKey: "operation",
        })
      ).status
    ).not.toBe(GitHubProviderResultStatus.Success);
  });
});
