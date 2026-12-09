import { isDeepStrictEqual } from "node:util";
import {
  GitHubIssueSyncState,
  type GitHubProjectCommand,
  GitHubProjectCommandKind,
} from "@repo/api/src/types/github-issue-sync";
import {
  getNotificationEntityPath,
  NotificationEntityKind,
} from "@repo/api/src/types/notification-routes";
import { ProjectStatus } from "@repo/api/src/types/project";
import {
  GitHubInstallationStatus,
  type GitHubSyncRequest,
  Prisma,
  withDb,
} from "@repo/database";
import {
  clearIssueProjectFieldValueWithProviderResult,
  createIssueProjectWithProviderResult,
  deleteIssueProjectFieldWithProviderResult,
  type GitHubIssueProject,
  type GitHubIssueProjectDetail,
  listRepositoryIssueProjectsWithProviderResult,
  projectItemFieldValueForPublication,
  readIssueProjectFieldsWithProviderResult,
  readIssueProjectItemFieldValuesWithProviderResult,
  readIssueProjectWithProviderResult,
  readRepositoryProjectOwnerWithProviderResult,
  setIssueProjectFieldValueWithProviderResult,
  updateIssueProjectFieldWithProviderResult,
  updateIssueProjectWithProviderResult,
} from "@repo/github/issue-projects";
import { GitHubProviderResultStatus } from "@repo/github/provider-result";
import {
  getUserTokenOctokit,
  type Octokit,
} from "@repo/github/user-token-auth";
import { z } from "zod";
import { resolveGitHubUserCredential } from "@/lib/github/github-user-credential";
import { sourceVisibleProjectWhere } from "@/lib/github/source-access";
import { jsonObjectSchema } from "@/lib/json-schema";
import { claimLeaseFence } from "./claim-fence";
import { mergeGitHubFields } from "./merge";
import { githubNativeProjectFieldService } from "./project-field-mutation-service";
import { publishFieldCreation } from "./project-field-publication-service";
import { publishProjectMembership } from "./project-membership-publication-service";
import { projectOperationMarker } from "./project-mutation-service";
import type { GitHubProjectPublicationMirror } from "./project-publication-receipts";
import {
  createdFieldConfigurationMatches,
  finishProjectPublication as finish,
  withOwnedClaim,
} from "./project-publication-receipts";
import {
  awaitMutationObservation,
  beginMutation,
  checkpoint,
  deferUnobservedMutation,
  type Publication,
  progressSchema,
  projectPublicationSchema,
  retry,
  retryCreationObservation,
  retryFailure,
} from "./project-publication-state";
import {
  type ProjectCommandInventory,
  readProjectCommandInventory,
} from "./project-publication-targets";
import { projectValueWriteDecision } from "./project-value-publication-conflicts";
import { githubSyncRequestQueue } from "./request-queue";
import { GitHubSyncRequestReason } from "./sync-request-reasons";

export const githubProjectPublicationService = {
  async execute(claim: GitHubSyncRequest) {
    const parsed = projectPublicationSchema.safeParse(claim.payload);
    if (!(parsed.success && claim.actorId)) {
      await retry(
        claim,
        GitHubSyncRequestReason.PublicationPermissionRequired,
        300
      );
      return;
    }
    const input = parsed.data;
    const projectId = input.command?.projectId ?? input.projectId;
    const context = await readContext(claim, projectId);
    if (!context) {
      await retry(
        claim,
        GitHubSyncRequestReason.PublicationPermissionRequired,
        300
      );
      return;
    }
    const owned = await withDb((db) =>
      db.gitHubSyncRequest.findFirst({
        where: claimLeaseFence(claim),
        select: { id: true },
      })
    );
    if (!owned) {
      return;
    }
    if (
      !(
        input.command ||
        isDeepStrictEqual(input.desired, {
          name: context.project.name,
          description: context.project.description ?? "",
          status: context.project.status,
        })
      )
    ) {
      await githubSyncRequestQueue.settle(claim);
      return;
    }
    const credential = await resolveGitHubUserCredential({
      organizationId: claim.organizationId,
      userId: claim.actorId,
      now: new Date(),
    });
    if (!credential.ok) {
      await retry(claim, `publication_${credential.denial}`, 300);
      return;
    }
    const client = getUserTokenOctokit(credential.credential.token);
    if (input.command?.kind === GitHubProjectCommandKind.Create) {
      await publishCreation(claim, input, context, client);
      return;
    }
    if (!context.mirror) {
      await retry(claim, GitHubSyncRequestReason.ProjectMappingRequired, 300);
      return;
    }
    if (!input.command) {
      await publishMetadata(claim, input, context.mirror, client);
      return;
    }
    if (input.command.kind === GitHubProjectCommandKind.CreateField) {
      const inventory = await inventoryForCommand(
        claim,
        input,
        context.mirror,
        client
      );
      if (!inventory) {
        return;
      }
      await publishFieldCreation(
        claim,
        input,
        input.command,
        context.mirror,
        inventory,
        client
      );
      return;
    }
    const inventory = await readProjectCommandInventory(
      claim,
      input.command,
      context.mirror,
      client
    );
    if (!inventory) {
      return;
    }
    await publishCommand(claim, input, context.mirror, inventory, client);
  },
};

export function projectSourceStatus(closed: boolean, previous: unknown) {
  if (closed) {
    return previous === ProjectStatus.Archived
      ? ProjectStatus.Archived
      : ProjectStatus.Completed;
  }
  return previous === ProjectStatus.InProgress
    ? ProjectStatus.InProgress
    : ProjectStatus.NotStarted;
}

function readContext(claim: GitHubSyncRequest, projectId: string | undefined) {
  return withDb(async (db) => {
    const config = await db.gitHubIssueSyncConfig.findFirst({
      where: { organizationId: claim.organizationId, enabled: true },
    });
    const actor = await db.user.findFirst({
      where: {
        id: claim.actorId ?? "",
        organizationId: claim.organizationId,
        active: true,
      },
      select: { id: true },
    });
    const project = await db.project.findFirst({
      where: {
        id: projectId,
        organizationId: claim.organizationId,
        AND: [sourceVisibleProjectWhere(claim.organizationId)],
      },
      include: {
        organization: { select: { slug: true } },
        teams: {
          where: { team: { organizationId: claim.organizationId } },
          select: { teamId: true },
          orderBy: { teamId: "asc" },
          take: 1,
        },
      },
    });
    if (!(config && actor && project)) {
      return null;
    }
    const mirror = await db.gitHubProjectMirror.findFirst({
      where: { organizationId: claim.organizationId, projectId: project.id },
      omit: { source: true },
    });
    return { project, mirror };
  });
}
type PublicationContext = NonNullable<Awaited<ReturnType<typeof readContext>>>;

async function publishMetadata(
  claim: GitHubSyncRequest,
  input: Publication,
  mirror: GitHubProjectPublicationMirror,
  client: Octokit
) {
  const current = await readIssueProjectWithProviderResult(
    client,
    mirror.nodeId,
    { pageSize: 1 }
  );
  if (current.status !== GitHubProviderResultStatus.Success) {
    await retryFailure(claim, current);
    return;
  }
  const remote = {
    name: current.value.title,
    description: current.value.shortDescription ?? "",
    status: projectSourceStatus(current.value.closed, input.desired.status),
  };
  const merged = mergeGitHubFields(input.base, input.desired, remote);
  if (Object.keys(merged.conflicts).length) {
    await withOwnedClaim(
      claim,
      async () => {
        await withDb((db) =>
          db.gitHubProjectMirror.updateMany({
            where: { id: mirror.id, organizationId: claim.organizationId },
            data: {
              state: GitHubIssueSyncState.Conflict,
              conflict: merged.conflicts,
            },
          })
        );
        await retry(claim, GitHubSyncRequestReason.FieldConflict, 300);
      },
      mirror.nodeId
    );
    return;
  }
  if (!isDeepStrictEqual(remote, merged.merged)) {
    if (await deferUnobservedMutation(claim, input)) {
      return;
    }
    if (!(await githubSyncRequestQueue.refreshBeforeWrite(claim))) {
      return;
    }
    const updated = await updateIssueProjectWithProviderResult(client, {
      projectId: mirror.nodeId,
      title: String(merged.merged.name),
      shortDescription: String(merged.merged.description),
      closed: terminalProjectStatus(merged.merged.status),
    });
    if (updated.status !== GitHubProviderResultStatus.Success) {
      await retryFailure(claim, updated);
      return;
    }
    await awaitMutationObservation(claim, input);
    return;
  }
  await finish(claim, mirror, {
    confirmed: merged.merged,
    conflict: Prisma.DbNull,
    state: GitHubIssueSyncState.Pending,
  });
}

async function inventoryForCommand(
  claim: GitHubSyncRequest,
  input: Publication,
  mirror: GitHubProjectPublicationMirror,
  client: Octokit
) {
  const progress = input.progress;
  const inventory = progress.fieldInventory ?? progress.inventory;
  if (inventory && !inventory.fields.pageInfo.hasNextPage) {
    return inventory;
  }
  const result = await readIssueProjectFieldsWithProviderResult(
    client,
    mirror.nodeId,
    { after: progress.fieldsAfter }
  );
  if (result.status !== GitHubProviderResultStatus.Success) {
    await retryFailure(claim, result);
    return null;
  }
  if (inventory && inventory.updatedAt !== result.value.updatedAt) {
    input.progress = progressSchema.parse({
      createAttempted: progress.createAttempted,
      createdFieldId: progress.createdFieldId,
      awaitingObservation: progress.awaitingObservation,
    });
    await checkpoint(claim, input);
    return null;
  }
  progress.fieldInventory = {
    ...result.value,
    fields: {
      ...result.value.fields,
      nodes: mergeRows(
        inventory?.fields.nodes ?? [],
        result.value.fields.nodes
      ),
    },
  };
  progress.fieldsAfter =
    result.value.fields.pageInfo.endCursor ?? progress.fieldsAfter;
  await checkpoint(claim, input);
  return null;
}

async function publishCommand(
  claim: GitHubSyncRequest,
  input: Publication,
  mirror: GitHubProjectPublicationMirror,
  inventory: ProjectCommandInventory,
  client: Octokit
) {
  const command = input.command;
  if (!command) {
    return;
  }
  if (command.kind === GitHubProjectCommandKind.Membership) {
    await publishProjectMembership(claim, input, command, mirror, client);
  } else if (
    command.kind === GitHubProjectCommandKind.SetFieldValue ||
    command.kind === GitHubProjectCommandKind.ClearFieldValue
  ) {
    await publishValue(claim, input, command, mirror, inventory, client);
  } else if (
    command.kind === GitHubProjectCommandKind.UpdateField ||
    command.kind === GitHubProjectCommandKind.DeleteField
  ) {
    await publishFieldChange(claim, input, command, mirror, inventory, client);
  }
}

async function publishValue(
  claim: GitHubSyncRequest,
  input: Publication,
  command: Extract<
    GitHubProjectCommand,
    {
      kind:
        | typeof GitHubProjectCommandKind.SetFieldValue
        | typeof GitHubProjectCommandKind.ClearFieldValue;
    }
  >,
  mirror: GitHubProjectPublicationMirror,
  inventory: ProjectCommandInventory,
  client: Octokit
) {
  if (
    !(
      inventory.items.nodes.some((row) => row.id === command.itemId) &&
      inventory.fields.nodes.some((row) => row.id === command.fieldId)
    )
  ) {
    await retry(
      claim,
      GitHubSyncRequestReason.ProjectFieldOwnershipRequired,
      300
    );
    return;
  }
  if (!input.progress.valuesComplete) {
    await readPublicationValuePage(claim, input, command.itemId, client);
    return;
  }
  const current = input.progress.values.find(
    (row) => fieldIdentity(row.field) === command.fieldId
  );
  const target = {
    projectId: mirror.nodeId,
    itemId: command.itemId,
    fieldId: command.fieldId,
  };
  const decision = await projectValueWriteDecision(
    claim,
    command,
    mirror,
    projectItemFieldValueForPublication(current),
    input.baseValue,
    current === undefined ? undefined : jsonObjectSchema.parse(current)
  );
  if (decision === null) {
    return;
  }
  if (!decision) {
    await finish(claim, mirror, {});
    return;
  }

  if (await deferUnobservedMutation(claim, input)) {
    return;
  }
  if (!(await beginMutation(claim, input))) {
    return;
  }
  const result =
    command.kind === GitHubProjectCommandKind.ClearFieldValue
      ? await clearIssueProjectFieldValueWithProviderResult(client, target)
      : await setIssueProjectFieldValueWithProviderResult(client, {
          ...target,
          value: command.value,
        });
  if (result.status !== GitHubProviderResultStatus.Success) {
    await retryFailure(claim, result);
    return;
  }
  await awaitMutationObservation(claim, input);
}

async function publishFieldChange(
  claim: GitHubSyncRequest,
  input: Publication,
  command: Extract<
    GitHubProjectCommand,
    {
      kind:
        | typeof GitHubProjectCommandKind.UpdateField
        | typeof GitHubProjectCommandKind.DeleteField;
    }
  >,
  mirror: GitHubProjectPublicationMirror,
  inventory: ProjectCommandInventory,
  client: Octokit
) {
  const field = inventory.fields.nodes.find(
    (row) => row.id === command.fieldId
  );
  if (!field) {
    if (command.kind === GitHubProjectCommandKind.DeleteField) {
      await finish(claim, mirror, {});
    } else {
      await rebindMissingNativeField(claim, mirror, command.fieldId);
    }
    return;
  }
  if (
    command.kind === GitHubProjectCommandKind.UpdateField &&
    fieldChangeObserved(command, field)
  ) {
    await finish(claim, mirror, {});
    return;
  }
  if (await deferUnobservedMutation(claim, input)) {
    return;
  }
  if (!(await beginMutation(claim, input))) {
    return;
  }
  const result =
    command.kind === GitHubProjectCommandKind.DeleteField
      ? await deleteIssueProjectFieldWithProviderResult(client, {
          fieldId: command.fieldId,
        })
      : await updateIssueProjectFieldWithProviderResult(client, {
          fieldId: command.fieldId,
          ...(command.name ? { name: command.name } : {}),
          ...command.configuration,
        });
  if (result.status !== GitHubProviderResultStatus.Success) {
    await retryFailure(claim, result);
    return;
  }
  await awaitMutationObservation(claim, input);
}

function fieldChangeObserved(
  command: Extract<
    GitHubProjectCommand,
    { kind: typeof GitHubProjectCommandKind.UpdateField }
  >,
  field: GitHubIssueProjectDetail["fields"]["nodes"][number]
) {
  if (command.name !== undefined && command.name !== field.name) {
    return false;
  }
  if (!createdFieldConfigurationMatches(command, field)) {
    return false;
  }
  const options = field.options;
  if (!Array.isArray(options)) {
    return !(
      command.configuration?.singleSelectOptions ||
      command.configuration?.multiSelectOptions
    );
  }
  const requested =
    command.configuration?.singleSelectOptions ??
    command.configuration?.multiSelectOptions ??
    [];
  return requested.every(
    (option, index) =>
      !option.id ||
      (options[index] &&
        typeof options[index] === "object" &&
        !Array.isArray(options[index]) &&
        options[index].id === option.id)
  );
}

function rebindMissingNativeField(
  claim: GitHubSyncRequest,
  mirror: GitHubProjectPublicationMirror,
  providerFieldId: string
) {
  return withOwnedClaim(
    claim,
    async () => {
      const mapping = await withDb((db) =>
        db.gitHubProjectFieldMirror.findFirst({
          where: {
            projectMirrorId: mirror.id,
            providerFieldId,
            deletedAt: null,
            projectMirror: { organizationId: claim.organizationId },
          },
        })
      );
      if (!(mapping && claim.actorId)) {
        await retry(
          claim,
          GitHubSyncRequestReason.ProjectFieldOwnershipRequired,
          300
        );
        return;
      }
      await withDb((db) =>
        db.gitHubProjectFieldMirror.updateMany({
          where: {
            id: mapping.id,
            projectMirror: { organizationId: claim.organizationId },
          },
          data: { confirmedDefinition: Prisma.JsonNull },
        })
      );
      await githubNativeProjectFieldService.enqueueDefinition(
        claim.organizationId,
        claim.actorId,
        mapping.customFieldId
      );
      await githubSyncRequestQueue.settle(claim);
    },
    mirror.nodeId
  );
}

async function publishCreation(
  claim: GitHubSyncRequest,
  input: Publication,
  context: PublicationContext,
  client: Octokit
) {
  const command = input.command;
  if (command?.kind !== GitHubProjectCommandKind.Create) {
    return;
  }
  const repository = await withDb((db) =>
    db.gitHubInstallationRepository.findFirst({
      where: {
        id: command.repositoryId,
        removedAt: null,
        installation: {
          organizationId: claim.organizationId,
          status: GitHubInstallationStatus.ACTIVE,
        },
      },
    })
  );
  if (!repository) {
    await retry(claim, GitHubSyncRequestReason.RepositoryUnavailable, 300);
    return;
  }
  if (context.mirror) {
    if (context.mirror.ownerId !== command.ownerId) {
      await retry(claim, GitHubSyncRequestReason.ProjectOwnerMismatch, 300);
      return;
    }
    await restoreCreatedProject(claim, context.mirror, context.project, client);
    return;
  }
  const owner = await readRepositoryProjectOwnerWithProviderResult(
    client,
    repository.owner,
    repository.name
  );
  if (owner.status !== GitHubProviderResultStatus.Success) {
    await retryFailure(claim, owner);
    return;
  }
  if (owner.value.owner.id !== command.ownerId) {
    await retry(claim, GitHubSyncRequestReason.ProjectOwnerMismatch, 300);
    return;
  }
  const projects = await listRepositoryIssueProjectsWithProviderResult(
    client,
    repository.owner,
    repository.name,
    { after: input.progress.createAfter }
  );
  if (projects.status !== GitHubProviderResultStatus.Success) {
    await retryFailure(claim, projects);
    return;
  }
  const found = projects.value.nodes.find(
    (row) => row.title === projectOperationMarker(claim)
  );
  if (found) {
    const recorded = await recordCreatedProject(
      claim,
      input,
      found,
      context.project.id,
      repository.id,
      repository.installationId
    );
    if (recorded) {
      await restoreCreatedProject(claim, recorded, context.project, client);
    }
    return;
  }
  if (projects.value.pageInfo.hasNextPage) {
    input.progress.createAfter = projects.value.pageInfo.endCursor ?? undefined;
    await checkpoint(claim, input);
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
  const created = await createIssueProjectWithProviderResult(client, {
    ownerId: command.ownerId,
    repositoryId: owner.value.id,
    title: projectOperationMarker(claim),
    clientMutationId: claim.operationKey,
  });
  if (created.status !== GitHubProviderResultStatus.Success) {
    await retryFailure(claim, created, input);
    return;
  }
  const recorded = await recordCreatedProject(
    claim,
    input,
    created.value,
    context.project.id,
    repository.id,
    repository.installationId
  );
  if (recorded) {
    await restoreCreatedProject(claim, recorded, context.project, client);
  }
}

function recordCreatedProject(
  claim: GitHubSyncRequest,
  input: Publication,
  source: GitHubIssueProject,
  projectId: string,
  repositoryId: string,
  installationId: string
) {
  return withOwnedClaim(
    claim,
    async () => {
      const existing = await withDb((db) =>
        db.gitHubProjectMirror.findFirst({
          where: {
            organizationId: claim.organizationId,
            host: "github.com",
            nodeId: source.id,
          },
        })
      );
      if (existing && existing.projectId !== projectId) {
        await retry(
          claim,
          GitHubSyncRequestReason.ProjectIdentityConflict,
          300
        );
        return null;
      }
      const mirror = await withDb((db) =>
        db.gitHubProjectMirror.upsert({
          where: {
            organizationId_host_nodeId: {
              organizationId: claim.organizationId,
              host: "github.com",
              nodeId: source.id,
            },
          },
          create: {
            organizationId: claim.organizationId,
            projectId,
            installationId,
            host: "github.com",
            nodeId: source.id,
            ownerId: source.owner.id,
            url: source.url,
            source: JSON.parse(JSON.stringify(source)),
            confirmed: {
              name: source.title,
              description: source.shortDescription ?? "",
              status: projectSourceStatus(source.closed, undefined),
            },
            state: GitHubIssueSyncState.Pending,
            observedAt: new Date(source.updatedAt),
            repositories: { connect: { id: repositoryId } },
          },
          update: {
            installationId,
            repositories: { connect: { id: repositoryId } },
            state: GitHubIssueSyncState.Pending,
          },
        })
      );
      input.progress.createAfter = undefined;
      await checkpoint(claim, input, true);
      return mirror;
    },
    source.id
  );
}

async function restoreCreatedProject(
  claim: GitHubSyncRequest,
  mirror: GitHubProjectPublicationMirror,
  project: PublicationContext["project"],
  client: Octokit
) {
  const current = await readIssueProjectWithProviderResult(
    client,
    mirror.nodeId,
    { pageSize: 1 }
  );
  if (current.status !== GitHubProviderResultStatus.Success) {
    await retryFailure(claim, current);
    return;
  }
  if (
    current.value.title !== project.name ||
    (current.value.shortDescription ?? "") !== (project.description ?? "") ||
    current.value.closed !== terminalProjectStatus(project.status)
  ) {
    if (!(await githubSyncRequestQueue.refreshBeforeWrite(claim))) {
      return;
    }
    const readme = current.value.readme ?? projectDeepLink(project);
    const updated = await updateIssueProjectWithProviderResult(client, {
      projectId: mirror.nodeId,
      title: project.name,
      shortDescription: project.description ?? "",
      closed: terminalProjectStatus(project.status),
      ...(readme ? { readme } : {}),
    });
    if (updated.status !== GitHubProviderResultStatus.Success) {
      await retryFailure(claim, updated);
      return;
    }
  }
  await finish(claim, mirror, {
    confirmed: {
      name: project.name,
      description: project.description ?? "",
      status: project.status,
    },
    conflict: Prisma.DbNull,
  });
}

function projectDeepLink(project: PublicationContext["project"]) {
  const origin = process.env.NEXT_PUBLIC_APP_URL ?? "https://app.closedloop.ai";
  const teamId = project.teams[0]?.teamId;
  if (!teamId) {
    return;
  }
  const path = getNotificationEntityPath({
    kind: NotificationEntityKind.Project,
    teamId,
    projectId: project.id,
  });
  return new URL(`/${project.organization.slug}${path}`, origin).toString();
}

function fieldIdentity(value: unknown) {
  const parsed = z.object({ id: z.string() }).safeParse(value);
  return parsed.success ? parsed.data.id : undefined;
}

function mergeRows<T extends { id?: string; field?: unknown }>(
  prior: T[],
  incoming: T[]
) {
  return [
    ...new Map<string, T>(
      [...prior, ...incoming].map((row) => [
        row.id ?? fieldIdentity(row.field) ?? JSON.stringify(row),
        row,
      ])
    ).values(),
  ];
}

function terminalProjectStatus(status: unknown) {
  return (
    status === ProjectStatus.Completed || status === ProjectStatus.Archived
  );
}

async function readPublicationValuePage(
  claim: GitHubSyncRequest,
  input: Publication,
  itemId: string,
  client: Octokit
) {
  const result = await readIssueProjectItemFieldValuesWithProviderResult(
    client,
    itemId,
    { after: input.progress.valuesAfter }
  );
  if (result.status !== GitHubProviderResultStatus.Success) {
    await retryFailure(claim, result);
    return;
  }
  input.progress.values = mergeRows(input.progress.values, result.value.nodes);
  input.progress.valuesAfter = result.value.pageInfo.endCursor ?? undefined;
  input.progress.valuesComplete = !result.value.pageInfo.hasNextPage;
  await checkpoint(claim, input);
  return;
}
