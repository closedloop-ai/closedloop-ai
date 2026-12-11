import type { Octokit } from "@octokit/rest";
import type { GitHubSyncRequest } from "@repo/database";
import { readGitHubIssueSourceIdentity } from "@repo/github/issue-source-identity";
import { readRepositoryIssue } from "@repo/github/issues";
import { GitHubProviderResultStatus } from "@repo/github/provider-result";
import { importGitHubIssue } from "./import-issue";
import { githubSyncRequestQueue } from "./request-queue";
import { GitHubSyncRequestReason } from "./sync-request-reasons";

type IssuePublicationTarget = {
  repositoryId: string;
  number: number;
  nodeId: string;
  repository: { owner: string; name: string };
};
export async function verifyIssuePublicationTarget(
  claim: GitHubSyncRequest,
  client: Octokit,
  mirror: IssuePublicationTarget
) {
  const result = await readRepositoryIssue(client, {
    owner: mirror.repository.owner,
    repo: mirror.repository.name,
    issueNumber: mirror.number,
  });
  if (result.status !== GitHubProviderResultStatus.Success) {
    await githubSyncRequestQueue.reschedule(
      claim,
      result.status,
      "retryAfterSeconds" in result
        ? (result.retryAfterSeconds ?? undefined)
        : undefined
    );
    return false;
  }
  return verifyObservedIssuePublicationTarget(claim, mirror, result.value);
}
export async function verifyObservedIssuePublicationTarget(
  claim: GitHubSyncRequest,
  mirror: IssuePublicationTarget,
  source: unknown
) {
  const identity = readGitHubIssueSourceIdentity(source);
  const actualNodeId =
    source && typeof source === "object" && "node_id" in source
      ? source.node_id
      : null;
  if (
    identity &&
    identity.owner.toLowerCase() === mirror.repository.owner.toLowerCase() &&
    identity.repo.toLowerCase() === mirror.repository.name.toLowerCase() &&
    identity.number === mirror.number &&
    actualNodeId === mirror.nodeId
  ) {
    return true;
  }
  if (actualNodeId !== mirror.nodeId) {
    await githubSyncRequestQueue.reschedule(
      claim,
      GitHubSyncRequestReason.IssueIdentityMismatch,
      300
    );
    return false;
  }
  await importGitHubIssue(claim.organizationId, mirror.repositoryId, source);
  await githubSyncRequestQueue.reschedule(
    claim,
    GitHubSyncRequestReason.IssueTargetChanged,
    1
  );
  return false;
}
