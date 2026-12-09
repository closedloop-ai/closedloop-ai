import { GitHubProjectCommandKind } from "@repo/api/src/types/github-issue-sync";
import { type GitHubSyncRequest, withDb } from "@repo/database";
import { z } from "zod";
import { parseJsonObject } from "@/lib/json-schema";
import { claimGenerationFence } from "./claim-fence";
import { githubProjectMutationService } from "./project-mutation-service";
import { githubSyncRequestQueue } from "./request-queue";
import { GitHubSyncRequestReason } from "./sync-request-reasons";
import { GitHubSyncWorkKind } from "./work-kind";

const requestSchema = z.object({ artifactId: z.uuid() });
export const githubNativeProjectMembershipService = {
  enqueue(organizationId: string, actorId: string, artifactId: string) {
    return withDb.tx(async (db) => {
      const config = await db.gitHubIssueSyncConfig.findFirst({
        where: { organizationId, enabled: true },
      });
      if (!config) {
        return;
      }
      const artifact = await db.artifact.findFirst({
        where: { id: artifactId, organizationId },
        select: { projectId: true },
      });
      if (!artifact) {
        return;
      }
      await db.$executeRaw`SELECT id FROM github_issue_mirrors WHERE artifact_id=${artifactId}::uuid AND organization_id=${organizationId}::uuid FOR UPDATE`;
      const mirror = await db.gitHubIssueMirror.findFirst({
        where: { organizationId, artifactId },
        select: { id: true, confirmed: true },
      });
      const pending = mirror
        ? true
        : await db.gitHubSyncRequest.findFirst({
            where: {
              organizationId,
              kind: GitHubSyncWorkKind.CreateIssue,
              payload: { path: ["artifactId"], equals: artifactId },
            },
            select: { id: true },
          });
      if (!pending) {
        return;
      }
      await githubSyncRequestQueue.enqueueLatest(organizationId, {
        subjectKey: `native-project:${artifactId}`,
        operationKey: `native-project:${artifactId}`,
        kind: GitHubSyncWorkKind.NativeProjectMembership,
        actorId,
        payload: { artifactId },
      });
      if (mirror) {
        await db.gitHubIssueMirror.updateMany({
          where: { id: mirror.id, organizationId },
          data: {
            confirmed: {
              ...(parseJsonObject(mirror.confirmed) ?? {}),
              nativeProjectIntentId: artifact.projectId,
            },
          },
        });
      }
    });
  },
  async execute(claim: GitHubSyncRequest) {
    const { artifactId } = requestSchema.parse(claim.payload);
    const context = await withDb(async (db) => {
      const mirror = await db.gitHubIssueMirror.findFirst({
        where: { organizationId: claim.organizationId, artifactId },
        include: {
          artifact: { select: { projectId: true } },
          projects: { select: { projectId: true } },
        },
      });
      if (!mirror) {
        return null;
      }
      const target = mirror.artifact.projectId
        ? await db.gitHubProjectMirror.findFirst({
            where: {
              organizationId: claim.organizationId,
              projectId: mirror.artifact.projectId,
            },
            select: { projectId: true },
          })
        : null;
      const pending = await db.gitHubSyncRequest.findMany({
        where: {
          organizationId: claim.organizationId,
          kind: GitHubSyncWorkKind.PublishProject,
          payload: { path: ["command", "artifactId"], equals: artifactId },
        },
        select: { id: true, payload: true },
      });
      return { mirror, targetId: target?.projectId ?? null, pending };
    });
    if (!(context && claim.actorId)) {
      await githubSyncRequestQueue.reschedule(
        claim,
        GitHubSyncRequestReason.IssuePublicationPending,
        5
      );
      return;
    }
    const confirmed = parseJsonObject(context.mirror.confirmed) ?? {};
    const managed = z
      .uuid()
      .nullable()
      .safeParse(confirmed.nativeManagedProjectId);
    const oldManaged = managed.success ? managed.data : null;
    const pending = context.pending.flatMap((row) => {
      const command = z
        .object({
          command: z.object({
            kind: z.literal(GitHubProjectCommandKind.Membership),
            projectId: z.uuid(),
            primary: z.literal(true),
            present: z.boolean(),
          }),
        })
        .safeParse(row.payload);
      return command.success ? [command.data.command] : [];
    });
    const removals = new Set(
      pending
        .filter((command) => command.projectId !== context.targetId)
        .map((command) => command.projectId)
    );
    if (oldManaged && oldManaged !== context.targetId) {
      removals.add(oldManaged);
    }
    let queued = false;
    for (const projectId of removals) {
      if (
        pending.some(
          (command) => command.projectId === projectId && !command.present
        )
      ) {
        continue;
      }
      const result = await githubProjectMutationService.enqueueCommand(
        claim.organizationId,
        claim.actorId,
        {
          kind: GitHubProjectCommandKind.Membership,
          projectId,
          artifactId,
          present: false,
          primary: true,
        }
      );
      if (!result.ok) {
        await githubSyncRequestQueue.reschedule(
          claim,
          GitHubSyncRequestReason.ProjectMembershipPublicationDenied,
          300
        );
        return;
      }
      queued = true;
    }
    const sourceHasTarget = context.mirror.projects.some(
      (project) => project.projectId === context.targetId
    );
    if (
      context.targetId &&
      oldManaged !== context.targetId &&
      !pending.some(
        (command) => command.projectId === context.targetId && command.present
      )
    ) {
      const result = await githubProjectMutationService.enqueueCommand(
        claim.organizationId,
        claim.actorId,
        {
          kind: GitHubProjectCommandKind.Membership,
          projectId: context.targetId,
          artifactId,
          present: true,
          primary: true,
        }
      );
      if (!result.ok) {
        await githubSyncRequestQueue.reschedule(
          claim,
          GitHubSyncRequestReason.ProjectMembershipPublicationDenied,
          300
        );
        return;
      }
      queued = true;
    }
    if (queued || pending.length || (context.targetId && !sourceHasTarget)) {
      await githubSyncRequestQueue.reschedule(
        claim,
        GitHubSyncRequestReason.ProjectMembershipPending,
        1
      );
      return;
    }
    await withDb.tx(async (db) => {
      await db.$executeRaw`SELECT id FROM github_issue_mirrors WHERE id=${context.mirror.id}::uuid AND organization_id=${claim.organizationId}::uuid FOR UPDATE`;
      const owned = await db.gitHubSyncRequest.updateMany({
        where: claimGenerationFence(claim),
        data: { updatedAt: new Date() },
      });
      if (!owned.count) {
        return;
      }
      const current = await db.gitHubIssueMirror.findFirst({
        where: { id: context.mirror.id, organizationId: claim.organizationId },
        select: { confirmed: true },
      });
      const data = Object.fromEntries(
        Object.entries(parseJsonObject(current?.confirmed) ?? {}).filter(
          ([key]) => key !== "nativeProjectIntentId"
        )
      );
      await db.gitHubIssueMirror.updateMany({
        where: { id: context.mirror.id, organizationId: claim.organizationId },
        data: {
          confirmed: {
            ...data,
            nativeProjectId: context.mirror.artifact.projectId,
          },
        },
      });
      await githubSyncRequestQueue.settle(claim);
    });
  },
};
