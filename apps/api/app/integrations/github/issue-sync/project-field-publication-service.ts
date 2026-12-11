import type {
  GitHubProjectCommand,
  GitHubProjectCommandKind,
} from "@repo/api/src/types/github-issue-sync";
import type { GitHubSyncRequest } from "@repo/database";
import {
  createIssueProjectFieldWithProviderResult,
  type GitHubProjectFieldInventory,
  updateIssueProjectFieldWithProviderResult,
} from "@repo/github/issue-projects";
import { GitHubProviderResultStatus } from "@repo/github/provider-result";
import type { Octokit } from "@repo/github/user-token-auth";
import { projectOperationMarker } from "./project-mutation-service";
import type { GitHubProjectPublicationMirror } from "./project-publication-receipts";
import {
  createdFieldConfigurationMatches,
  finishProjectPublication as finish,
  nativeFieldCreationWasCancelled,
  recordCreatedNativeField,
} from "./project-publication-receipts";
import {
  beginMutation,
  checkpoint,
  invalidateInventories,
  type Publication,
  retry,
  retryCreationObservation,
  retryFailure,
} from "./project-publication-state";
import { githubSyncRequestQueue } from "./request-queue";
import { GitHubSyncRequestReason } from "./sync-request-reasons";

export async function publishFieldCreation(
  claim: GitHubSyncRequest,
  input: Publication,
  command: Extract<
    GitHubProjectCommand,
    { kind: typeof GitHubProjectCommandKind.CreateField }
  >,
  mirror: GitHubProjectPublicationMirror,
  inventory: GitHubProjectFieldInventory,
  client: Octokit
) {
  const marker = projectOperationMarker(claim);
  const field = input.progress.createdFieldId
    ? inventory.fields.nodes.find(
        (row) => row.id === input.progress.createdFieldId
      )
    : inventory.fields.nodes.find((row) => row.name === marker);
  if (!field) {
    await publishMissingFieldCreation(
      claim,
      input,
      command,
      mirror,
      inventory,
      client
    );
    return;
  }
  if (!field.id) {
    await retry(
      claim,
      GitHubSyncRequestReason.ProjectFieldCreationUnconfirmed,
      300
    );
    return;
  }
  if (
    !(await recordFieldCreationReceipt(
      claim,
      input,
      command,
      mirror,
      field,
      field.id,
      inventory.updatedAt
    ))
  ) {
    return;
  }
  if (field.dataType !== command.dataType) {
    await retry(
      claim,
      GitHubSyncRequestReason.ProjectFieldTypeUnconfirmed,
      300
    );
    return;
  }
  if (
    field.name !== command.name ||
    !createdFieldConfigurationMatches(command, field)
  ) {
    if (!(await beginMutation(claim, input))) {
      return;
    }
    const renamed = await updateIssueProjectFieldWithProviderResult(client, {
      fieldId: field.id,
      name: command.name,
      ...command.configuration,
    });
    if (renamed.status !== GitHubProviderResultStatus.Success) {
      await retryFailure(claim, renamed);
      return;
    }
    await checkpoint(claim, input);
    return;
  }
  await finish(claim, mirror, {});
}

async function publishMissingFieldCreation(
  claim: GitHubSyncRequest,
  input: Publication,
  command: Extract<
    GitHubProjectCommand,
    { kind: typeof GitHubProjectCommandKind.CreateField }
  >,
  mirror: GitHubProjectPublicationMirror,
  inventory: GitHubProjectFieldInventory,
  client: Octokit
) {
  if (
    command.nativeFieldId &&
    (await nativeFieldCreationWasCancelled(
      claim,
      mirror,
      command.nativeFieldId,
      inventory.fields.nodes.flatMap((row) => (row.id ? [row.id] : []))
    ))
  ) {
    await finish(claim, mirror, {});
    return;
  }
  if (input.progress.createAttempted) {
    await retryCreationObservation(claim, input);
    return;
  }
  if (!(await githubSyncRequestQueue.refreshBeforeWrite(claim))) {
    return;
  }
  input.progress.createAttempted = true;
  if (!(await checkpoint(claim, input, true))) {
    return;
  }
  const created = await createIssueProjectFieldWithProviderResult(client, {
    projectId: mirror.nodeId,
    name: projectOperationMarker(claim),
    dataType: command.dataType,
    ...command.configuration,
  });
  if (created.status !== GitHubProviderResultStatus.Success) {
    await retryFailure(claim, created, input);
    return;
  }
  if (!created.value.id) {
    await retry(
      claim,
      GitHubSyncRequestReason.ProjectFieldCreationUnconfirmed,
      300
    );
    return;
  }
  input.progress.createdFieldId = created.value.id;
  invalidateInventories(input);
  await checkpoint(claim, input);
  return;
}

async function recordFieldCreationReceipt(
  claim: GitHubSyncRequest,
  input: Publication,
  command: Extract<
    GitHubProjectCommand,
    { kind: typeof GitHubProjectCommandKind.CreateField }
  >,
  mirror: GitHubProjectPublicationMirror,
  field: GitHubProjectFieldInventory["fields"]["nodes"][number],
  fieldId: string,
  projectUpdatedAt: string
) {
  input.progress.createdFieldId = fieldId;
  if (!(await checkpoint(claim, input, true))) {
    return false;
  }
  if (!command.nativeFieldId) {
    return true;
  }
  const recorded = await recordCreatedNativeField(
    claim,
    mirror,
    fieldId,
    command.nativeFieldId,
    field,
    projectUpdatedAt
  );
  if (!recorded) {
    invalidateInventories(input);
    await checkpoint(claim, input);
  }
  return recorded;
}
