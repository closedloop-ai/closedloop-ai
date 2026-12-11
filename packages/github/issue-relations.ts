import "server-only";
import type { Octokit } from "@octokit/rest";
import { GitHubIssueRelationLane } from "@repo/api/src/types/github-issue-sync";
import { z } from "zod";
import { toGitHubProviderFailure } from "./provider-error-classification";
import { GitHubProviderResultStatus } from "./provider-result";

const pageInfoSchema = z
  .object({
    hasNextPage: z.boolean(),
    endCursor: z.string().nullable(),
  })
  .refine((page) => !page.hasNextPage || Boolean(page.endCursor));
const nodeSchema = z.object({ id: z.string().min(1) }).passthrough();
const connectionSchema = z.object({
  nodes: z.array(nodeSchema),
  pageInfo: pageInfoSchema,
});
const pullRequestFields =
  "id databaseId number title url state isDraft headRefName headRefOid repository{id nameWithOwner}";
const selections = {
  [GitHubIssueRelationLane.ClosingPullRequests]: `closedByPullRequestsReferences(first:100,after:$after){nodes{${pullRequestFields}} pageInfo{hasNextPage endCursor}}`,
  [GitHubIssueRelationLane.LinkedBranches]:
    "linkedBranches(first:100,after:$after){nodes{id ref{id name target{oid} repository{id nameWithOwner}}} pageInfo{hasNextPage endCursor}}",
  [GitHubIssueRelationLane.Timeline]: `timelineItems(first:100,after:$after,itemTypes:[CROSS_REFERENCED_EVENT,REFERENCED_EVENT,CLOSED_EVENT,CONNECTED_EVENT,DISCONNECTED_EVENT]){nodes{__typename ... on CrossReferencedEvent{id createdAt willCloseTarget source{__typename ... on PullRequest{${pullRequestFields}} ... on Issue{id number title url repository{id nameWithOwner}}}} ... on ReferencedEvent{id createdAt commit{oid url messageHeadline repository{id nameWithOwner}}} ... on ClosedEvent{id createdAt closer{__typename ... on PullRequest{${pullRequestFields}} ... on Commit{oid url}}} ... on ConnectedEvent{id createdAt subject{__typename ... on PullRequest{${pullRequestFields}} ... on Issue{id number title url}}} ... on DisconnectedEvent{id createdAt subject{__typename ... on PullRequest{${pullRequestFields}} ... on Issue{id number title url}}}} pageInfo{hasNextPage endCursor}}`,
};
const connectionNames = {
  [GitHubIssueRelationLane.ClosingPullRequests]:
    "closedByPullRequestsReferences",
  [GitHubIssueRelationLane.LinkedBranches]: "linkedBranches",
  [GitHubIssueRelationLane.Timeline]: "timelineItems",
};

export async function readIssueRelationsPage(
  octokit: Octokit,
  issueId: string,
  lane: GitHubIssueRelationLane,
  after?: string
) {
  try {
    const raw = await octokit.graphql(
      `query($issueId:ID!,$after:String){node(id:$issueId){... on Issue{${selections[lane]}}}}`,
      { issueId, after }
    );
    const envelope = z
      .object({ node: z.record(z.string(), z.unknown()) })
      .parse(raw);
    const value = connectionSchema.parse(envelope.node[connectionNames[lane]]);
    return { status: GitHubProviderResultStatus.Success, value } as const;
  } catch (error) {
    return toGitHubProviderFailure(error);
  }
}

export async function setIssueClosingPullRequest(
  octokit: Octokit,
  input: {
    issueId: string;
    pullRequestId: string;
    attached: boolean;
    operationKey: string;
  }
) {
  const mutation = input.attached
    ? "addCloseIssueReferences"
    : "removeCloseIssueReferences";
  const inputType = input.attached
    ? "AddCloseIssueReferencesInput"
    : "RemoveCloseIssueReferencesInput";
  try {
    const raw = await octokit.graphql(
      `mutation($input:${inputType}!){${mutation}(input:$input){issue{id} clientMutationId}}`,
      {
        input: {
          issueId: input.issueId,
          pullRequestIds: [input.pullRequestId],
          clientMutationId: input.operationKey,
        },
      }
    );
    const value = z
      .object({ issue: nodeSchema, clientMutationId: z.string().nullable() })
      .parse(z.record(z.string(), z.unknown()).parse(raw)[mutation]);
    if (value.issue.id !== input.issueId) {
      throw new Error("Closing reference returned another issue");
    }
    return { status: GitHubProviderResultStatus.Success, value } as const;
  } catch (error) {
    return toGitHubProviderFailure(error);
  }
}

export async function readIssueLinkPullRequest(
  octokit: Octokit,
  input: { owner: string; repo: string; number: number }
) {
  try {
    const result = await octokit.pulls.get({
      owner: input.owner,
      repo: input.repo,
      pull_number: input.number,
    });
    const value = z
      .object({
        node_id: z.string().min(1),
        number: z.number().int().positive(),
        html_url: z.url(),
      })
      .passthrough()
      .parse(result.data);
    return { status: GitHubProviderResultStatus.Success, value } as const;
  } catch (error) {
    return toGitHubProviderFailure(error);
  }
}
