import type {
  GitHubProjectCommand,
  GitHubProjectCommandKind,
} from "@repo/api/src/types/github-issue-sync";
import {
  GitHubInstallationStatus,
  type GitHubSyncRequest,
  withDb,
} from "@repo/database";
import {
  addIssueProjectItemWithProviderResult,
  removeIssueProjectItemWithProviderResult,
} from "@repo/github/issue-projects";
import { readIssueProjectMembershipPage } from "@repo/github/issues";
import { GitHubProviderResultStatus } from "@repo/github/provider-result";
import type { Octokit } from "@repo/github/user-token-auth";
import { sourceVisibleIssueMirrorWhere } from "@/lib/github/source-access";
import type { GitHubProjectPublicationMirror } from "./project-publication-receipts";
import { finishProjectPublication as finish } from "./project-publication-receipts";
import {
  awaitMutationObservation,
  beginMutation,
  checkpoint,
  deferUnobservedMutation,
  type Publication,
  retry,
  retryFailure,
} from "./project-publication-state";
import { verifyIssuePublicationTarget } from "./publication-target";
import { GitHubSyncRequestReason } from "./sync-request-reasons";

export async function publishProjectMembership(
  claim: GitHubSyncRequest,
  input: Publication,
  command: Extract<
    GitHubProjectCommand,
    { kind: typeof GitHubProjectCommandKind.Membership }
  >,
  mirror: GitHubProjectPublicationMirror,
  client: Octokit
) {
  const issue = await withDb((db) =>
    db.gitHubIssueMirror.findFirst({
      where: {
        organizationId: claim.organizationId,
        AND: [sourceVisibleIssueMirrorWhere(claim.organizationId)],
        artifactId: command.artifactId,
        artifact: { organizationId: claim.organizationId },
        repository: {
          removedAt: null,
          installation: {
            organizationId: claim.organizationId,
            status: GitHubInstallationStatus.ACTIVE,
          },
        },
      },
      include: { repository: true },
    })
  );
  if (!issue) {
    await retry(claim, GitHubSyncRequestReason.IssueMappingRequired, 300);
    return;
  }
  if (!(await verifyIssuePublicationTarget(claim, client, issue))) {
    return;
  }
  if (
    !(await observeMembership(
      claim,
      input,
      issue.nodeId,
      mirror.nodeId,
      client
    ))
  ) {
    return;
  }
  const itemId = input.progress.membershipItemId;
  if (command.present && !itemId) {
    if (await deferUnobservedMutation(claim, input)) {
      return;
    }
    if (!(await beginMutation(claim, input))) {
      return;
    }
    const added = await addIssueProjectItemWithProviderResult(client, {
      projectId: mirror.nodeId,
      contentId: issue.nodeId,
    });
    if (added.status !== GitHubProviderResultStatus.Success) {
      await retryFailure(claim, added);
      return;
    }
    await awaitMutationObservation(claim, input);
    return;
  }
  if (!command.present && itemId) {
    if (await deferUnobservedMutation(claim, input)) {
      return;
    }
    if (!(await beginMutation(claim, input))) {
      return;
    }
    const removed = await removeIssueProjectItemWithProviderResult(client, {
      projectId: mirror.nodeId,
      itemId,
    });
    if (removed.status !== GitHubProviderResultStatus.Success) {
      await retryFailure(claim, removed);
      return;
    }
    await awaitMutationObservation(claim, input);
    return;
  }
  await finish(
    claim,
    mirror,
    {},
    {
      ...issue,
      ...primaryMembershipReceipt(command),
    }
  );
}

async function observeMembership(
  claim: GitHubSyncRequest,
  input: Publication,
  issueNodeId: string,
  projectNodeId: string,
  client: Octokit
) {
  if (input.progress.membershipComplete) {
    return true;
  }
  const observed = await readIssueProjectMembershipPage(
    client,
    issueNodeId,
    input.progress.membershipAfter
  );
  if (observed.status !== GitHubProviderResultStatus.Success) {
    await retryFailure(claim, observed);
    return false;
  }
  const present = observed.value.nodes.find(
    (row) => row.project.id === projectNodeId
  );
  if (present) {
    input.progress.membershipItemId = present.id;
    input.progress.membershipComplete = true;
  } else if (observed.value.pageInfo.hasNextPage) {
    input.progress.membershipAfter =
      observed.value.pageInfo.endCursor ?? undefined;
    await checkpoint(claim, input);
    return false;
  } else {
    input.progress.membershipComplete = true;
  }

  return true;
}

function primaryMembershipReceipt(
  command: Extract<
    GitHubProjectCommand,
    { kind: typeof GitHubProjectCommandKind.Membership }
  >
) {
  if (!command.primary) {
    return {};
  }
  return { primaryProjectId: command.present ? command.projectId : null };
}
