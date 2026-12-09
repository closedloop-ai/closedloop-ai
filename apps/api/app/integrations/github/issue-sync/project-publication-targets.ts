import type { GitHubProjectCommand } from "@repo/api/src/types/github-issue-sync";
import type { GitHubSyncRequest } from "@repo/database";
import {
  type GitHubIssueProjectDetail,
  readIssueProjectCommandTargetsWithProviderResult,
} from "@repo/github/issue-projects";
import { GitHubProviderResultStatus } from "@repo/github/provider-result";
import type { Octokit } from "@repo/github/user-token-auth";
import type { GitHubProjectPublicationMirror } from "./project-publication-receipts";
import { githubSyncRequestQueue } from "./request-queue";
import { GitHubSyncRequestReason } from "./sync-request-reasons";

export type ProjectCommandInventory = {
  fields: Pick<GitHubIssueProjectDetail["fields"], "nodes">;
  items: {
    nodes: Pick<
      GitHubIssueProjectDetail["items"]["nodes"][number],
      "id" | "content"
    >[];
  };
};

export async function readProjectCommandInventory(
  claim: GitHubSyncRequest,
  command: GitHubProjectCommand,
  mirror: GitHubProjectPublicationMirror,
  client: Octokit
): Promise<ProjectCommandInventory | null> {
  const result = await readIssueProjectCommandTargetsWithProviderResult(
    client,
    {
      projectId: mirror.nodeId,
      ...("itemId" in command ? { itemId: command.itemId } : {}),
      ...("fieldId" in command ? { fieldId: command.fieldId } : {}),
    }
  );
  if (result.status !== GitHubProviderResultStatus.Success) {
    await githubSyncRequestQueue.reschedule(
      claim,
      result.status,
      "retryAfterSeconds" in result
        ? (result.retryAfterSeconds ?? undefined)
        : undefined
    );
    return null;
  }
  const value = result.value;
  if (
    !value.project ||
    value.project.id !== mirror.nodeId ||
    value.project.owner.id !== mirror.ownerId
  ) {
    await githubSyncRequestQueue.reschedule(
      claim,
      GitHubSyncRequestReason.ProjectOwnershipRequired,
      300
    );
    return null;
  }
  if (
    (value.item &&
      (value.item.project.id !== mirror.nodeId ||
        ("itemId" in command && value.item.id !== command.itemId))) ||
    (value.field &&
      (value.field.project.id !== mirror.nodeId ||
        ("fieldId" in command && value.field.id !== command.fieldId)))
  ) {
    await githubSyncRequestQueue.reschedule(
      claim,
      GitHubSyncRequestReason.ProjectFieldOwnershipRequired,
      300
    );
    return null;
  }
  return {
    fields: { nodes: value.field ? [value.field] : [] },
    items: { nodes: value.item ? [value.item] : [] },
  };
}
