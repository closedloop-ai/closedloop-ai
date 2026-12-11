import "server-only";
import type { Octokit } from "@octokit/rest";
import { normalizeRepoFullName } from "@repo/api/src/types/branch-repository";
import { z } from "zod";
import { readGitHubIssueSourceIdentity } from "./issue-source-identity";
import { toGitHubProviderFailure } from "./provider-error-classification";
import { GitHubProviderResultStatus } from "./provider-result";
import { parseGitHubPullRequestUrl } from "./pull-request-url";

export async function readPullRequestClosingIssueReferences(
  octokit: Octokit,
  pullRequestNodeId: string,
  after?: string
) {
  try {
    const raw = await octokit.graphql(
      `query($pullRequestId:ID!,$after:String){node(id:$pullRequestId){... on PullRequest{
        id number url repository{id databaseId:fullDatabaseId nameWithOwner}
        closingIssuesReferences(first:50,after:$after){nodes{id number url repository{id databaseId:fullDatabaseId nameWithOwner}} pageInfo{hasNextPage endCursor}}
      }}}`,
      { pullRequestId: pullRequestNodeId, after }
    );
    const value = z.object({ node: pullRequestSchema }).parse(raw).node;
    if (value.id !== pullRequestNodeId) {
      throw new Error("Pull request reference response identity mismatch");
    }
    return { status: GitHubProviderResultStatus.Success, value } as const;
  } catch (error) {
    return toGitHubProviderFailure(error);
  }
}

export function readPullRequestIssueReferenceWebhook(raw: unknown) {
  const parsed = webhookSchema.safeParse(raw);
  if (!parsed.success) {
    return null;
  }
  const event = parsed.data;
  const identity = parseGitHubPullRequestUrl(event.pull_request.html_url);
  if (
    !identity ||
    normalizeRepoFullName(identity.fullName) !==
      normalizeRepoFullName(event.repository.full_name)
  ) {
    return null;
  }
  return {
    installationId: String(event.installation.id),
    githubRepoId: String(event.repository.id),
    pullRequestNodeId: event.pull_request.node_id,
    pullRequestUrl: event.pull_request.html_url,
  };
}

const providerRepositorySchema = z.object({
  id: z.string().min(1),
  databaseId: z
    .union([z.string().regex(/^[1-9]\d*$/), z.number().int().positive().safe()])
    .transform(String),
  nameWithOwner: z.string().min(1),
});
const issueReferenceSchema = z
  .object({
    id: z.string().min(1),
    number: z.number().int().positive().safe(),
    url: z.url(),
    repository: providerRepositorySchema,
  })
  .refine((issue) => {
    const identity = readGitHubIssueSourceIdentity({
      html_url: issue.url,
      number: issue.number,
    });
    return (
      identity &&
      normalizeRepoFullName(`${identity.owner}/${identity.repo}`) ===
        normalizeRepoFullName(issue.repository.nameWithOwner)
    );
  });
const pullRequestSchema = z
  .object({
    id: z.string().min(1),
    number: z.number().int().positive().safe(),
    url: z.url(),
    repository: providerRepositorySchema,
    closingIssuesReferences: z.object({
      nodes: z.array(issueReferenceSchema),
      pageInfo: z
        .object({ hasNextPage: z.boolean(), endCursor: z.string().nullable() })
        .refine((page) => !page.hasNextPage || Boolean(page.endCursor)),
    }),
  })
  .refine((pullRequest) => {
    const identity = parseGitHubPullRequestUrl(pullRequest.url);
    return (
      identity &&
      identity.number === pullRequest.number &&
      normalizeRepoFullName(identity.fullName) ===
        normalizeRepoFullName(pullRequest.repository.nameWithOwner)
    );
  });
const webhookSchema = z.object({
  installation: z.object({ id: z.number().int().positive().safe() }),
  repository: z.object({
    id: z.number().int().positive().safe(),
    full_name: z.string().min(1),
  }),
  pull_request: z.object({ node_id: z.string().min(1), html_url: z.url() }),
});

export type GitHubPullRequestClosingIssueReferences = z.infer<
  typeof pullRequestSchema
>;
