import { isDeepStrictEqual } from "node:util";
import { gitHubIssueStatusMappingsSchema } from "@repo/api/src/types/github-issue-status-mapping";
import { GitHubIssueSyncState } from "@repo/api/src/types/github-issue-sync";
import {
  GitHubInstallationStatus,
  type GitHubSyncRequest,
  withDb,
} from "@repo/database";
import { readIssueProjectMembershipPage } from "@repo/github/issues";
import { GitHubProviderResultStatus } from "@repo/github/provider-result";
import { z } from "zod";
import { lockDocumentRows } from "@/app/documents/document-row-lock";
import { acquireInstallationClient } from "@/lib/github/installation-client";
import { sourceVisibleIssueMirrorWhere } from "@/lib/github/source-access";
import { parseJsonObject } from "@/lib/json-schema";
import { claimGenerationFence, holdClaim } from "./claim-fence";
import { githubSyncRequestQueue } from "./request-queue";
import { githubIssueStatusMappingWorker } from "./status-mapping-worker";
import { GitHubSyncRequestReason } from "./sync-request-reasons";
import { GitHubSyncWorkKind } from "./work-kind";

const membershipRequestSchema = z.object({
  historical: z.boolean().optional(),
  artifactId: z.uuid(),
  after: z.string().optional(),
  projectMirrorIds: z.array(z.uuid()).default([]),
});

export const githubIssueProjectMembershipService = {
  async execute(claim: GitHubSyncRequest) {
    const input = membershipRequestSchema.parse(claim.payload);
    const mirror = await withDb((db) =>
      db.gitHubIssueMirror.findFirst({
        where: {
          organizationId: claim.organizationId,
          artifactId: input.artifactId,
          AND: [sourceVisibleIssueMirrorWhere(claim.organizationId)],
          repository: {
            removedAt: null,
            installation: {
              organizationId: claim.organizationId,
              status: GitHubInstallationStatus.ACTIVE,
            },
          },
        },
        include: { repository: { include: { installation: true } } },
      })
    );
    if (!mirror) {
      await githubSyncRequestQueue.reschedule(
        claim,
        GitHubSyncRequestReason.IssueUnavailable,
        300
      );
      return;
    }
    const client = await acquireInstallationClient(
      mirror.repository.installation.installationId
    );
    if (client.status !== GitHubProviderResultStatus.Success) {
      await githubSyncRequestQueue.reschedule(claim, client.status);
      return;
    }
    const result = await readIssueProjectMembershipPage(
      client.value,
      mirror.nodeId,
      input.after
    );
    if (result.status !== GitHubProviderResultStatus.Success) {
      await githubSyncRequestQueue.reschedule(
        claim,
        result.status,
        "retryAfterSeconds" in result
          ? (result.retryAfterSeconds ?? undefined)
          : undefined
      );
      return;
    }
    const providerIds = result.value.nodes.map((item) => item.project.id);
    const projects = await withDb((db) =>
      db.gitHubProjectMirror.findMany({
        where: {
          organizationId: claim.organizationId,
          host: mirror.host,
          nodeId: { in: providerIds },
        },
        select: { id: true, nodeId: true, projectId: true },
      })
    );
    const known = new Set(projects.map((project) => project.nodeId));
    const missing = providerIds.filter((id) => !known.has(id));
    const projectReads: GitHubSyncRequest[] = [];
    for (const nodeId of missing) {
      projectReads.push(
        await githubSyncRequestQueue.enqueue(claim.organizationId, {
          subjectKey: mirror.repositoryId,
          operationKey: `project-read:${nodeId}`,
          kind: GitHubSyncWorkKind.Project,
          payload: {
            repositoryId: mirror.repositoryId,
            projectId: nodeId,
            ...(input.historical ? { historical: true } : {}),
          },
        })
      );
    }
    if (projectReads.length) {
      await githubSyncRequestQueue.reschedule(
        claim,
        GitHubSyncRequestReason.ProjectImportPending,
        projectImportWaitSeconds(projectReads, new Date())
      );
      return;
    }
    const ids = [
      ...new Set([
        ...input.projectMirrorIds,
        ...projects.map((project) => project.id),
      ]),
    ];
    if (result.value.pageInfo.hasNextPage) {
      await withDb((db) =>
        db.gitHubSyncRequest.updateMany({
          where: claimGenerationFence(claim),
          data: {
            payload: {
              artifactId: input.artifactId,
              after: result.value.pageInfo.endCursor,
              projectMirrorIds: ids,
              ...(input.historical ? { historical: true } : {}),
            },
            claimedAt: null,
            nextAttemptAt: new Date(),
          },
        })
      );
      return;
    }
    await withDb.tx(async (db) => {
      if (!(await holdClaim(db, claim, claimGenerationFence))) {
        return;
      }
      await lockDocumentRows(db, [mirror.artifactId], claim.organizationId);
      await db.$executeRaw`SELECT id FROM github_issue_mirrors WHERE id=${mirror.id}::uuid AND organization_id=${claim.organizationId}::uuid FOR UPDATE`;
      const current = await db.gitHubIssueMirror.findFirst({
        where: { id: mirror.id, organizationId: claim.organizationId },
        include: {
          artifact: { select: { projectId: true } },
          projects: { select: { projectId: true } },
        },
      });
      if (!current) {
        return;
      }
      const sourceProjects = await db.gitHubProjectMirror.findMany({
        where: { id: { in: ids }, organizationId: claim.organizationId },
        select: { projectId: true },
      });
      const confirmed = parseJsonObject(current.confirmed) ?? {};
      const sourceProjectIds = sourceProjects.map((row) => row.projectId);
      const statusBase = parseJsonObject(current.statusMappingBase);
      const removedStatusAuthority =
        typeof statusBase?.projectId === "string" &&
        !sourceProjectIds.includes(statusBase.projectId);
      const primary = chooseSourcePrimaryProject(
        current.artifact.projectId,
        current.projects.map((row) => row.projectId),
        sourceProjects.map((row) => row.projectId),
        current.projectsComplete,
        Object.hasOwn(confirmed, "nativeProjectIntentId")
      );
      const pending = await db.gitHubSyncRequest.findFirst({
        where: {
          organizationId: claim.organizationId,
          kind: GitHubSyncWorkKind.NativeProjectMembership,
          payload: { path: ["artifactId"], equals: current.artifactId },
        },
        select: { id: true },
      });
      await db.gitHubIssueMirror.update({
        select: { id: true },
        where: { id: current.id, organizationId: claim.organizationId },
        data: {
          projects: { set: ids.map((id) => ({ id })) },
          projectsComplete: true,
          ...(removedStatusAuthority ? { statusMappingBase: {} } : {}),
          confirmed: { ...confirmed, nativeProjectId: primary },
          state: membershipState(Boolean(current.conflict), Boolean(pending)),
        },
      });
      await db.artifact.updateMany({
        where: { id: current.artifactId, organizationId: claim.organizationId },
        data: { projectId: primary },
      });
      const configuration = await db.gitHubIssueSyncConfig.findUnique({
        where: { organizationId: claim.organizationId },
        select: { statusMappings: true },
      });
      const authority = gitHubIssueStatusMappingsSchema
        .parse(configuration?.statusMappings ?? [])
        .find((rule) => rule.repositoryId === mirror.repositoryId);
      if (
        authority &&
        sourceProjectIds.includes(authority.projectId) &&
        !current.projects.some((row) => row.projectId === authority.projectId)
      ) {
        await githubIssueStatusMappingWorker.refresh(
          claim.organizationId,
          authority.projectId
        );
      }
      await githubSyncRequestQueue.settle(claim);
    });
  },
};

export function chooseSourcePrimaryProject(
  current: string | null,
  previous: string[],
  incoming: string[],
  complete: boolean,
  pendingNativeIntent: boolean
) {
  if (pendingNativeIntent) {
    return current;
  }
  if (
    complete &&
    isDeepStrictEqual([...previous].sort(), [...incoming].sort())
  ) {
    return current;
  }
  if (current && (incoming.includes(current) || !previous.includes(current))) {
    return current;
  }
  return [...incoming].sort()[0] ?? null;
}

function membershipState(conflict: boolean, pending: boolean) {
  if (conflict) {
    return GitHubIssueSyncState.Conflict;
  }
  return pending ? GitHubIssueSyncState.Pending : GitHubIssueSyncState.Current;
}

export function projectImportWaitSeconds(
  projectReads: readonly Pick<
    GitHubSyncRequest,
    "createdAt" | "nextAttemptAt"
  >[],
  now: Date
) {
  const waits = projectReads.flatMap((read) => [
    now.getTime() - read.createdAt.getTime(),
    read.nextAttemptAt.getTime() - now.getTime(),
  ]);
  const seconds = Math.ceil(Math.max(0, ...waits) / 1000);
  return Math.min(PROJECT_IMPORT_MAX_WAIT_SECONDS, Math.max(1, seconds));
}

const PROJECT_IMPORT_MAX_WAIT_SECONDS = 300;
