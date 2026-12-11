import {
  GitHubIssueSyncState,
  GitHubProjectCommandKind,
  gitHubProjectCommandSchema,
} from "@repo/api/src/types/github-issue-sync";
import { ProjectStatus } from "@repo/api/src/types/project";
import { GitHubInstallationStatus, type Prisma } from "@repo/database";
import type { GitHubIssueProject } from "@repo/github/issue-projects";
import {
  isProjectPublicationMarker,
  readIssuePublicationMarkers,
} from "@repo/github/issue-publication-body";
import type { gitHubIssuePayloadSchema } from "@repo/github/issues";
import { z } from "zod";
import { GitHubSyncWorkKind } from "./work-kind";

export async function adoptPendingIssuePublication(
  db: Prisma.TransactionClient,
  organizationId: string,
  repositoryId: string,
  source: z.infer<typeof gitHubIssuePayloadSchema>
) {
  const user = z
    .object({ id: z.number().int().positive().safe(), login: z.string() })
    .safeParse(source.user);
  if (!user.success) {
    return;
  }
  for (const marker of readIssuePublicationMarkers(source.body)) {
    if (marker.organizationId !== organizationId) {
      continue;
    }
    const artifact = z.uuid().safeParse(marker.artifactId);
    if (!artifact.success) {
      continue;
    }
    const request = await db.gitHubSyncRequest.findFirst({
      where: {
        organizationId,
        subjectKey: repositoryId,
        kind: GitHubSyncWorkKind.CreateIssue,
        actorId: { not: null },
        payload: { path: ["artifactId"], equals: artifact.data },
      },
    });
    if (!request?.actorId) {
      continue;
    }
    const payload = z
      .object({ publisherGithubUserId: z.string() })
      .safeParse(request.payload);
    if (
      !payload.success ||
      payload.data.publisherGithubUserId !== String(user.data.id)
    ) {
      continue;
    }
    const actor = await db.user.findFirst({
      where: { id: request.actorId, organizationId, active: true },
      select: { id: true },
    });
    if (!actor) {
      continue;
    }
    const native = await db.artifact.findFirst({
      where: { id: artifact.data, organizationId, githubIssueMirror: null },
      select: { id: true },
    });
    if (!native) {
      continue;
    }
    await db.gitHubIssueMirror.upsert({
      select: { id: true },
      where: {
        organizationId_host_nodeId: {
          organizationId,
          host: "github.com",
          nodeId: source.node_id,
        },
      },
      create: {
        organizationId,
        artifactId: native.id,
        repositoryId,
        host: "github.com",
        nodeId: source.node_id,
        number: source.number,
        url: source.html_url,
        state: GitHubIssueSyncState.Pending,
        source: {},
        confirmed: {},
        observedAt: new Date(0),
      },
      update: {},
    });
    return;
  }
}

export async function adoptPendingProjectPublication(
  db: Prisma.TransactionClient,
  organizationId: string,
  repositoryId: string | undefined,
  source: GitHubIssueProject
) {
  if (!isProjectPublicationMarker(source.title)) {
    return null;
  }
  const request = await db.gitHubSyncRequest.findFirst({
    where: {
      organizationId,
      kind: GitHubSyncWorkKind.PublishProject,
      payload: { path: ["identityMarker"], equals: source.title },
      actorId: { not: null },
    },
  });
  if (!request?.actorId) {
    return null;
  }
  const input = z
    .object({
      command: gitHubProjectCommandSchema,
      desired: z.object({
        name: z.string(),
        description: z.string(),
        status: z.enum(ProjectStatus),
      }),
    })
    .safeParse(request.payload);
  if (
    !input.success ||
    input.data.command.kind !== GitHubProjectCommandKind.Create
  ) {
    return null;
  }
  const command = input.data.command;
  if (
    (repositoryId !== undefined && command.repositoryId !== repositoryId) ||
    command.ownerId !== source.owner.id
  ) {
    return null;
  }
  const authorizedRepository = await db.gitHubInstallationRepository.findFirst({
    where: {
      id: command.repositoryId,
      removedAt: null,
      installation: { organizationId, status: GitHubInstallationStatus.ACTIVE },
    },
    select: { id: true },
  });
  if (!authorizedRepository) {
    return null;
  }
  const actor = await db.user.findFirst({
    where: { id: request.actorId, organizationId, active: true },
    select: { id: true },
  });
  const project = await db.project.findFirst({
    where: { id: command.projectId, organizationId },
    select: { id: true },
  });
  if (!(actor && project)) {
    return null;
  }
  const mapped = await db.gitHubProjectMirror.findFirst({
    where: { organizationId, projectId: project.id },
    select: { nodeId: true },
  });
  if (mapped && mapped.nodeId !== source.id) {
    return null;
  }
  await db.gitHubProjectMirror.upsert({
    select: { id: true },
    where: {
      organizationId_host_nodeId: {
        organizationId,
        host: "github.com",
        nodeId: source.id,
      },
    },
    create: {
      organizationId,
      projectId: project.id,
      host: "github.com",
      nodeId: source.id,
      ownerId: source.owner.id,
      url: source.url,
      source: {},
      confirmed: input.data.desired,
      observedAt: new Date(0),
      state: GitHubIssueSyncState.Pending,
    },
    update: {},
  });
  return input.data.desired;
}
