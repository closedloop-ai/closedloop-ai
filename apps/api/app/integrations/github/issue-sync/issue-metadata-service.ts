import { isDeepStrictEqual } from "node:util";
import type { GitHubSyncQueued } from "@repo/api/src/types/github-issue-metadata";
import {
  GitHubIssueHierarchyLane,
  type GitHubIssueMetadataCommand,
  GitHubIssueMetadataCommandKind,
  GitHubIssueMetadataOptionsLane,
  GitHubIssueSyncState,
  GitHubSyncConflictChoice,
  type GitHubSyncConflictResolution,
  gitHubIssueMetadataCommandSchema,
} from "@repo/api/src/types/github-issue-sync";
import { Result, Status } from "@repo/api/src/types/result";
import {
  GitHubInstallationStatus,
  type GitHubSyncRequest,
  type Prisma,
  withDb,
} from "@repo/database";
import {
  issueHierarchyRelationships,
  readIssueHierarchyPage,
  setIssueHierarchyRelationship,
} from "@repo/github/issue-hierarchy";
import {
  readIssueMetadataCapabilities,
  readIssueMetadataOptionsPage,
  updateRepositoryIssueLabel,
} from "@repo/github/issue-metadata";
import {
  readRepositoryIssue,
  updateRepositoryIssue,
} from "@repo/github/issues";
import { GitHubProviderResultStatus } from "@repo/github/provider-result";
import {
  getUserTokenOctokit,
  type Octokit,
} from "@repo/github/user-token-auth";
import { z } from "zod";
import { resolveGitHubUserCredential } from "@/lib/github/github-user-credential";
import { sourceVisibleIssueMirrorWhere } from "@/lib/github/source-access";
import { jsonObjectSchema, parseJsonObject } from "@/lib/json-schema";
import {
  checkpointClaim,
  claimGenerationFence,
  holdClaim,
} from "./claim-fence";
import { retryProviderFailure as retryFailure } from "./provider-failure-retry";
import { verifyIssuePublicationTarget } from "./publication-target";
import { githubSyncRequestQueue } from "./request-queue";
import { GitHubSyncRequestReason } from "./sync-request-reasons";
import { GitHubSyncWorkKind } from "./work-kind";

const payloadSchema = z.object({
  command: gitHubIssueMetadataCommandSchema,
  base: z.json().optional(),
  page: z.number().int().positive().safe().default(1),
  after: z.string().optional(),
  nodes: z.array(jsonObjectSchema).default([]),
});

export const githubIssueMetadataService = {
  async readOptions(
    organizationId: string,
    actorId: string,
    artifactId: string,
    lane: GitHubIssueMetadataOptionsLane,
    page = 1
  ): Promise<Result<Awaited<ReturnType<typeof readIssueMetadataOptionsPage>>>> {
    const context = await readContext(organizationId, actorId, artifactId);
    if (!context) {
      return Result.err(Status.Forbidden);
    }
    const credential = await resolveGitHubUserCredential({
      organizationId,
      userId: actorId,
      now: new Date(),
    });
    if (!credential.ok) {
      return Result.err(Status.Forbidden);
    }
    return Result.ok(
      await readIssueMetadataOptionsPage(
        getUserTokenOctokit(credential.credential.token),
        target(context),
        lane,
        page
      )
    );
  },
  async readCapabilities(
    organizationId: string,
    actorId: string,
    artifactId: string
  ) {
    const context = await readContext(organizationId, actorId, artifactId);
    if (!context) {
      return null;
    }
    const credential = await resolveGitHubUserCredential({
      organizationId,
      userId: actorId,
      now: new Date(),
    });
    if (!credential.ok) {
      return deniedActions(credential.denial);
    }
    const result = await readIssueMetadataCapabilities(
      getUserTokenOctokit(credential.credential.token),
      context.mirror.nodeId
    );
    return result.status === GitHubProviderResultStatus.Success
      ? capabilityActions(result.value)
      : deniedActions(result.status);
  },
  enqueueCommand(
    organizationId: string,
    actorId: string,
    raw: GitHubIssueMetadataCommand
  ): Promise<Result<GitHubSyncQueued>> {
    const parsed = gitHubIssueMetadataCommandSchema.safeParse(raw);
    if (!parsed.success) {
      return Promise.resolve(Result.err(Status.BadRequest));
    }
    return withDb.tx(async () => {
      const command = parsed.data;
      const context = await readContext(
        organizationId,
        actorId,
        command.artifactId
      );
      if (!context) {
        return Result.err(Status.Forbidden);
      }
      if ("relatedArtifactId" in command) {
        if (command.relatedArtifactId === command.artifactId) {
          return Result.err(Status.BadRequest);
        }
        if (!(await relatedMirror(organizationId, command.relatedArtifactId))) {
          return Result.err(Status.Forbidden);
        }
      }
      const base = commandBaseline(command, context.mirror.source);
      const request = await githubSyncRequestQueue.enqueueLatest(
        organizationId,
        {
          subjectKey: context.mirror.repositoryId,
          operationKey: metadataOperationKey(command),
          kind: GitHubSyncWorkKind.PublishIssueMetadata,
          actorId,
          payload: { command, base },
        }
      );
      await withDb((db) =>
        db.gitHubIssueMirror.updateMany({
          where: { id: context.mirror.id, organizationId },
          data: { state: GitHubIssueSyncState.Pending },
        })
      );
      return Result.ok({ accepted: true as const, requestId: request.id });
    });
  },
  async execute(claim: GitHubSyncRequest) {
    const parsed = payloadSchema.safeParse(claim.payload);
    if (!(parsed.success && claim.actorId)) {
      await retry(claim, GitHubSyncRequestReason.InvalidMetadataRequest, 300);
      return;
    }
    const input = parsed.data;
    const context = await readContext(
      claim.organizationId,
      claim.actorId,
      input.command.artifactId
    );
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
        where: claimGenerationFence(claim),
        select: { id: true },
      })
    );
    if (!owned) {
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
    if (!(await verifyIssuePublicationTarget(claim, client, context.mirror))) {
      return;
    }
    const capabilities = await readIssueMetadataCapabilities(
      client,
      context.mirror.nodeId
    );
    if (capabilities.status !== GitHubProviderResultStatus.Success) {
      await retryFailure(claim, capabilities);
      return;
    }
    if (!capabilityActions(capabilities.value)[input.command.kind].canQueue) {
      await retry(
        claim,
        GitHubSyncRequestReason.ProviderOperationNotPermitted,
        300
      );
      return;
    }
    if (input.command.kind === GitHubIssueMetadataCommandKind.UpdateLabel) {
      await publishLabel(claim, input, context, client);
    } else if (
      input.command.kind === GitHubIssueMetadataCommandKind.SetMilestone ||
      input.command.kind === GitHubIssueMetadataCommandKind.SetType
    ) {
      await publishSharedMetadata(claim, input, context, client);
    } else {
      await publishRelationship(claim, input, context, client);
    }
  },
  async resolveQueuedConflicts(
    organizationId: string,
    actorId: string,
    artifactId: string,
    choices: GitHubSyncConflictResolution["choices"]
  ) {
    const requests = await withDb((db) =>
      db.gitHubSyncRequest.findMany({
        where: {
          organizationId,
          kind: GitHubSyncWorkKind.PublishIssueMetadata,
          payload: { path: ["command", "artifactId"], equals: artifactId },
        },
      })
    );
    const mirror = await withDb((db) =>
      db.gitHubIssueMirror.findFirst({
        where: { organizationId, artifactId },
        select: { conflict: true },
      })
    );
    const conflicts = parseJsonObject(mirror?.conflict) ?? {};
    for (const request of requests) {
      const parsed = payloadSchema.safeParse(request.payload);
      if (!parsed.success) {
        continue;
      }
      const key = commandField(parsed.data.command);
      const conflict = parseJsonObject(conflicts[key]);
      if (!(conflict && choices[key])) {
        continue;
      }
      let command = parsed.data.command;
      if (choices[key] === GitHubSyncConflictChoice.Github) {
        command = commandWithRemoteValue(command, conflict.remote);
      }
      await githubSyncRequestQueue.enqueueLatest(organizationId, {
        subjectKey: request.subjectKey,
        operationKey: request.operationKey,
        kind: GitHubSyncWorkKind.PublishIssueMetadata,
        actorId,
        payload: { command, base: conflict.remote },
      });
    }
  },
};

function readContext(
  organizationId: string,
  actorId: string,
  artifactId: string
) {
  return withDb(async (db) => {
    const config = await db.gitHubIssueSyncConfig.findFirst({
      where: { organizationId, enabled: true },
    });
    const actor = await db.user.findFirst({
      where: { id: actorId, organizationId, active: true },
      select: { id: true },
    });
    const mirror = await db.gitHubIssueMirror.findFirst({
      where: {
        organizationId,
        artifactId,
        AND: [sourceVisibleIssueMirrorWhere(organizationId)],
        artifact: { organizationId },
        repository: {
          removedAt: null,
          installation: {
            organizationId,
            status: GitHubInstallationStatus.ACTIVE,
          },
        },
      },
      include: { repository: true },
    });
    return config && actor && mirror ? { mirror } : null;
  });
}
type Context = NonNullable<Awaited<ReturnType<typeof readContext>>>;
type Payload = z.infer<typeof payloadSchema>;

function relatedMirror(organizationId: string, artifactId: string) {
  return withDb((db) =>
    db.gitHubIssueMirror.findFirst({
      where: {
        organizationId,
        artifactId,
        artifact: { organizationId },
        AND: [sourceVisibleIssueMirrorWhere(organizationId)],
      },
    })
  );
}

async function publishSharedMetadata(
  claim: GitHubSyncRequest,
  input: Payload,
  context: Context,
  client: Octokit
) {
  const command = input.command;
  if (
    !(
      command.kind === GitHubIssueMetadataCommandKind.SetMilestone ||
      command.kind === GitHubIssueMetadataCommandKind.SetType
    )
  ) {
    return;
  }
  const source = await readRepositoryIssue(client, {
    ...target(context),
    issueNumber: context.mirror.number,
  });
  if (source.status !== GitHubProviderResultStatus.Success) {
    await retryFailure(claim, source);
    return;
  }
  const remote = commandBaseline(command, source.value);
  const desired =
    command.kind === GitHubIssueMetadataCommandKind.SetMilestone
      ? command.milestoneNumber
      : command.issueType;
  if (isDeepStrictEqual(remote, desired)) {
    await finish(claim, context);
    return;
  }
  if (!isDeepStrictEqual(remote, input.base)) {
    await markConflict(claim, context, commandField(command), desired, remote);
    return;
  }
  if (!(await githubSyncRequestQueue.refreshBeforeWrite(claim))) {
    return;
  }
  const result = await updateRepositoryIssue(
    client,
    { ...target(context), issueNumber: context.mirror.number },
    command.kind === GitHubIssueMetadataCommandKind.SetMilestone
      ? { milestone: command.milestoneNumber }
      : { issueType: command.issueType }
  );
  if (result.status !== GitHubProviderResultStatus.Success) {
    await retryFailure(claim, result);
    return;
  }
  if (!isDeepStrictEqual(commandBaseline(command, result.value), desired)) {
    await retry(
      claim,
      GitHubSyncRequestReason.ProviderIgnoredMetadataUpdate,
      300
    );
    return;
  }
  await finish(claim, context);
}

async function publishLabel(
  claim: GitHubSyncRequest,
  input: Payload,
  context: Context,
  client: Octokit
) {
  const command = input.command;
  if (command.kind !== GitHubIssueMetadataCommandKind.UpdateLabel) {
    return;
  }
  const labels = await readIssueMetadataOptionsPage(
    client,
    target(context),
    GitHubIssueMetadataOptionsLane.Labels,
    input.page
  );
  if (labels.status !== GitHubProviderResultStatus.Success) {
    await retryFailure(claim, labels);
    return;
  }
  const label = labels.value.nodes.find((row) => row.id === command.labelId);
  if (!label) {
    if (labels.value.nextPage) {
      input.page = labels.value.nextPage;
      await checkpoint(claim, input);
    } else {
      await retry(claim, GitHubSyncRequestReason.SourceLabelNotFound, 300);
    }
    return;
  }
  const remote = labelDefinition(jsonObjectSchema.parse(label));
  const desired = {
    ...command.definition,
    description: command.definition.description ?? "",
  };
  if (isDeepStrictEqual(remote, desired)) {
    await finish(claim, context);
    return;
  }
  if (input.base !== null && !isDeepStrictEqual(remote, input.base)) {
    await markConflict(claim, context, commandField(command), desired, remote);
    return;
  }
  if (typeof label.name !== "string") {
    await retry(claim, GitHubSyncRequestReason.InvalidSourceLabel, 300);
    return;
  }
  if (!(await githubSyncRequestQueue.refreshBeforeWrite(claim))) {
    return;
  }
  const updated = await updateRepositoryIssueLabel(
    client,
    target(context),
    label.name,
    command.definition
  );
  if (updated.status !== GitHubProviderResultStatus.Success) {
    await retryFailure(claim, updated);
    return;
  }
  if (
    updated.value.id !== command.labelId ||
    !isDeepStrictEqual(
      labelDefinition(jsonObjectSchema.parse(updated.value)),
      desired
    )
  ) {
    await retry(claim, GitHubSyncRequestReason.ProviderIgnoredLabelUpdate, 300);
    return;
  }
  await finish(claim, context);
}

async function publishRelationship(
  claim: GitHubSyncRequest,
  input: Payload,
  context: Context,
  client: Octokit
) {
  const command = input.command;
  if (!("relatedArtifactId" in command)) {
    return;
  }
  const related = await relatedMirror(
    claim.organizationId,
    command.relatedArtifactId
  );
  if (!related) {
    await retry(claim, GitHubSyncRequestReason.RelatedIssueUnavailable, 300);
    return;
  }
  const lane = relationshipLane(command.kind);
  const observed = await readIssueHierarchyPage(
    client,
    context.mirror.nodeId,
    lane,
    input.after
  );
  if (observed.status !== GitHubProviderResultStatus.Success) {
    await retryFailure(claim, observed);
    return;
  }
  const rows = new Map(input.nodes.map((row) => [String(row.id), row]));
  for (const row of observed.value.nodes) {
    rows.set(row.id, jsonObjectSchema.parse(row));
  }
  const nodes = [...rows.values()];
  if (observed.value.pageInfo.hasNextPage) {
    input.nodes = nodes;
    input.after = observed.value.pageInfo.endCursor ?? undefined;
    await checkpoint(claim, input);
    return;
  }
  const relationships = issueHierarchyRelationships(
    context.mirror.nodeId,
    lane,
    nodes
  );
  const present = relationships.some((edge) =>
    relationshipMatches(
      command.kind,
      edge,
      context.mirror.nodeId,
      related.nodeId
    )
  );
  if (present === command.present) {
    await finish(claim, context, related);
    return;
  }
  if (!(await githubSyncRequestQueue.refreshBeforeWrite(claim))) {
    return;
  }
  input.nodes = [];
  input.after = undefined;
  if (!(await checkpoint(claim, input, true))) {
    return;
  }
  if (
    command.kind === GitHubIssueMetadataCommandKind.Duplicate &&
    command.present
  ) {
    const identity = z
      .object({ id: z.number().int().positive().safe() })
      .safeParse(related.source);
    if (!identity.success) {
      await retry(
        claim,
        GitHubSyncRequestReason.RelatedIssueIdentityUnavailable,
        300
      );
      return;
    }
    const result = await updateRepositoryIssue(
      client,
      { ...target(context), issueNumber: context.mirror.number },
      {
        state: "closed",
        stateReason: "duplicate",
        duplicateIssueId: identity.data.id,
      }
    );
    if (result.status !== GitHubProviderResultStatus.Success) {
      await retryFailure(claim, result);
      return;
    }
  } else {
    const result = await setIssueHierarchyRelationship(client, {
      kind: command.kind,
      issueId: context.mirror.nodeId,
      relatedIssueId: related.nodeId,
      present: command.present,
      operationKey: claim.operationKey,
    });
    if (result.status !== GitHubProviderResultStatus.Success) {
      await retryFailure(claim, result);
      return;
    }
  }
  await finish(claim, context, related);
}

async function finish(
  claim: GitHubSyncRequest,
  context: Context,
  related?: { artifactId: string; repositoryId: string; number: number }
) {
  await withDb.tx(async (db) => {
    if (!(await holdClaim(db, claim, claimGenerationFence))) {
      return;
    }
    for (const issue of [context.mirror, ...(related ? [related] : [])]) {
      await githubSyncRequestQueue.enqueue(claim.organizationId, {
        subjectKey: issue.repositoryId,
        operationKey: `metadata-observe:${issue.artifactId}:${claim.operationKey}:${claim.claimGeneration}`,
        kind: GitHubSyncWorkKind.Issue,
        payload: {
          repositoryId: issue.repositoryId,
          issueNumber: issue.number,
        },
      });
      for (const lane of Object.values(GitHubIssueHierarchyLane)) {
        await githubSyncRequestQueue.enqueueLatest(claim.organizationId, {
          subjectKey: issue.repositoryId,
          operationKey: `hierarchy:${issue.artifactId}:${lane}`,
          kind: GitHubSyncWorkKind.IssueHierarchy,
          payload: { artifactId: issue.artifactId, lane },
        });
      }
    }
    await githubSyncRequestQueue.settle(claim);
  });
}

function capabilityActions(
  capabilities: Extract<
    Awaited<ReturnType<typeof readIssueMetadataCapabilities>>,
    { status: typeof GitHubProviderResultStatus.Success }
  >["value"]
) {
  return Object.fromEntries(
    Object.values(GitHubIssueMetadataCommandKind).map((kind) => {
      let allowed = capabilities.canManageMetadata;
      if (kind === GitHubIssueMetadataCommandKind.Parent) {
        allowed =
          capabilities.canManageRelationships &&
          ["addSubIssue", "removeSubIssue"].every((name) =>
            capabilities.mutations.includes(name)
          );
      }
      if (kind === GitHubIssueMetadataCommandKind.BlockedBy) {
        allowed =
          capabilities.canManageRelationships &&
          ["addBlockedBy", "removeBlockedBy"].every((name) =>
            capabilities.mutations.includes(name)
          );
      }
      if (kind === GitHubIssueMetadataCommandKind.Related) {
        allowed =
          capabilities.canManageRelationships &&
          ["addRelatesTo", "removeRelatesTo"].every((name) =>
            capabilities.mutations.includes(name)
          );
      }
      if (kind === GitHubIssueMetadataCommandKind.Duplicate) {
        allowed =
          capabilities.canManageRelationships &&
          capabilities.supportsDuplicateReason &&
          capabilities.mutations.includes("unmarkIssueAsDuplicate");
      }
      return [
        kind,
        allowed
          ? { canQueue: true }
          : { canQueue: false, reason: "provider_operation_not_permitted" },
      ];
    })
  );
}

function deniedActions(reason: string) {
  return Object.fromEntries(
    Object.values(GitHubIssueMetadataCommandKind).map((kind) => [
      kind,
      { canQueue: false, reason },
    ])
  );
}
function target(context: Context) {
  return {
    owner: context.mirror.repository.owner,
    repo: context.mirror.repository.name,
  };
}
const retry = githubSyncRequestQueue.reschedule;
function checkpoint(
  claim: GitHubSyncRequest,
  input: Payload,
  keepClaim = false
) {
  return withDb((db) =>
    checkpointClaim(db, claim, claimGenerationFence, input, keepClaim)
  );
}

function commandBaseline(command: GitHubIssueMetadataCommand, raw: unknown) {
  const source = parseJsonObject(raw);
  if (command.kind === GitHubIssueMetadataCommandKind.SetMilestone) {
    return parseJsonObject(source?.milestone)?.number ?? null;
  }
  if (command.kind === GitHubIssueMetadataCommandKind.SetType) {
    return parseJsonObject(source?.type)?.name ?? null;
  }
  if (command.kind === GitHubIssueMetadataCommandKind.UpdateLabel) {
    const labels = z.array(jsonObjectSchema).safeParse(source?.labels);
    const label = labels.success
      ? labels.data.find((row) => row.id === command.labelId)
      : null;
    return label ? labelDefinition(label) : null;
  }
  return null;
}
function labelDefinition(label: Prisma.JsonObject) {
  return {
    name: label.name,
    color:
      typeof label.color === "string" ? label.color.toLowerCase() : label.color,
    description: label.description ?? "",
  };
}
function commandField(command: GitHubIssueMetadataCommand) {
  if (command.kind === GitHubIssueMetadataCommandKind.SetMilestone) {
    return "milestone";
  }
  if (command.kind === GitHubIssueMetadataCommandKind.SetType) {
    return "issueType";
  }
  return command.kind === GitHubIssueMetadataCommandKind.UpdateLabel
    ? `label:${command.labelId}`
    : command.kind;
}
function metadataOperationKey(command: GitHubIssueMetadataCommand) {
  if (command.kind === GitHubIssueMetadataCommandKind.UpdateLabel) {
    return `issue-label-definition:${command.artifactId}:${command.labelId}`;
  }
  if (
    command.kind === GitHubIssueMetadataCommandKind.Parent ||
    command.kind === GitHubIssueMetadataCommandKind.Duplicate
  ) {
    return `issue-metadata:${command.artifactId}:${command.kind}`;
  }
  return `issue-metadata:${command.artifactId}:${command.kind}:${"relatedArtifactId" in command ? command.relatedArtifactId : "value"}`;
}
function relationshipLane(kind: GitHubIssueMetadataCommandKind) {
  if (kind === GitHubIssueMetadataCommandKind.Parent) {
    return GitHubIssueHierarchyLane.Parent;
  }
  if (kind === GitHubIssueMetadataCommandKind.BlockedBy) {
    return GitHubIssueHierarchyLane.BlockedBy;
  }
  return kind === GitHubIssueMetadataCommandKind.Duplicate
    ? GitHubIssueHierarchyLane.DuplicateOf
    : GitHubIssueHierarchyLane.Related;
}
function relationshipMatches(
  kind: GitHubIssueMetadataCommandKind,
  edge: ReturnType<typeof issueHierarchyRelationships>[number],
  issueId: string,
  relatedId: string
) {
  if (
    kind === GitHubIssueMetadataCommandKind.Parent ||
    kind === GitHubIssueMetadataCommandKind.BlockedBy
  ) {
    return edge.sourceNodeId === relatedId && edge.targetNodeId === issueId;
  }
  if (kind === GitHubIssueMetadataCommandKind.Duplicate) {
    return edge.sourceNodeId === issueId && edge.targetNodeId === relatedId;
  }
  return (
    [edge.sourceNodeId, edge.targetNodeId].includes(issueId) &&
    [edge.sourceNodeId, edge.targetNodeId].includes(relatedId)
  );
}
async function markConflict(
  claim: GitHubSyncRequest,
  context: Context,
  field: string,
  local: unknown,
  remote: unknown
) {
  await withDb.tx(async (db) => {
    if (!(await holdClaim(db, claim, claimGenerationFence))) {
      return;
    }
    const current = await db.gitHubIssueMirror.findFirst({
      where: { id: context.mirror.id, organizationId: claim.organizationId },
      select: { conflict: true },
    });
    await db.gitHubIssueMirror.updateMany({
      where: { id: context.mirror.id, organizationId: claim.organizationId },
      data: {
        state: GitHubIssueSyncState.Conflict,
        conflict: {
          ...(parseJsonObject(current?.conflict) ?? {}),
          [field]: {
            local: z.json().parse(local),
            remote: z.json().parse(remote),
          },
        },
      },
    });
    await retry(claim, GitHubSyncRequestReason.FieldConflict, 300);
  });
}
function commandWithRemoteValue(
  command: GitHubIssueMetadataCommand,
  remote: unknown
): GitHubIssueMetadataCommand {
  if (command.kind === GitHubIssueMetadataCommandKind.SetMilestone) {
    return gitHubIssueMetadataCommandSchema.parse({
      ...command,
      milestoneNumber: remote,
    });
  }
  if (command.kind === GitHubIssueMetadataCommandKind.SetType) {
    return gitHubIssueMetadataCommandSchema.parse({
      ...command,
      issueType: remote,
    });
  }
  return command.kind === GitHubIssueMetadataCommandKind.UpdateLabel
    ? gitHubIssueMetadataCommandSchema.parse({ ...command, definition: remote })
    : command;
}
