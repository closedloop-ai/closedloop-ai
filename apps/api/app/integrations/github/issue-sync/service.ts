import { gitHubIssueStatusMappingsSchema } from "@repo/api/src/types/github-issue-status-mapping";
import {
  type GitHubIssueSyncSettings,
  GitHubIssueSyncState,
  type GitHubIssueSyncStatus,
  gitHubIssueSyncStatusSchema,
} from "@repo/api/src/types/github-issue-sync";
import { Result, Status } from "@repo/api/src/types/result";
import { GitHubInstallationStatus, Prisma, withDb } from "@repo/database";
import { v7 } from "uuid";
import { githubIssueStatusMappingService } from "./status-mapping-service";
import { githubIssueStatusMappingWorker } from "./status-mapping-worker";
import { GitHubSyncWorkKind } from "./work-kind";

export const githubIssueSyncService = {
  async read(organizationId: string) {
    const [configuration, repositories, requests] = await withDb(async (db) =>
      Promise.all([
        db.gitHubIssueSyncConfig.findUnique({ where: { organizationId } }),
        db.gitHubInstallationRepository.findMany({
          where: { installation: { organizationId }, removedAt: null },
          include: {
            issueSync: true,
            _count: {
              select: { issueMirrors: true, issueProjectMirrors: true },
            },
          },
        }),
        db.$queryRaw<{ repositoryId: string; count: number }[]>(Prisma.sql`
          SELECT target.repository_id AS "repositoryId",COUNT(DISTINCT q.id)::int AS count
          FROM github_sync_requests q
          CROSS JOIN LATERAL (
            SELECT r.id AS repository_id FROM github_installation_repositories r
              JOIN github_installations installation ON installation.id=r.installation_id
              WHERE installation.organization_id=q.organization_id AND r.id::text=q.subject_key
            UNION SELECT issue.repository_id FROM github_issue_mirrors issue
              WHERE issue.organization_id=q.organization_id AND issue.artifact_id::text=COALESCE(q.payload->>'artifactId',q.payload#>>'{command,artifactId}')
            UNION SELECT relation."A" FROM github_project_mirrors project
              JOIN "_GitHubRepositoryProjectMirrors" relation ON relation."B"=project.id
              WHERE project.organization_id=q.organization_id AND project.project_id::text=COALESCE(q.payload->>'projectId',q.payload#>>'{command,projectId}',replace(q.subject_key,'project:',''))
            UNION SELECT repository.id FROM github_installation_repositories repository
              JOIN github_installations installation ON installation.id=repository.installation_id
              WHERE installation.organization_id=q.organization_id AND repository.id::text=COALESCE(q.payload->>'repositoryId',q.payload#>>'{command,repositoryId}')
          ) target
          WHERE q.organization_id=${organizationId}::uuid AND q.kind IN (${Prisma.join(outboundKinds)})
          GROUP BY target.repository_id`),
      ])
    );
    const enabled = configuration?.enabled ?? false;
    const pending = new Map(
      requests.map((row) => [row.repositoryId, row.count])
    );
    const rows = repositories.map((repository) => {
      const progress = repository.issueSync;
      return {
        repositoryId: repository.id,
        repositoryFullName: repository.fullName,
        state: enabled
          ? (progress?.state ?? GitHubIssueSyncState.Pending)
          : GitHubIssueSyncState.Disabled,
        importedIssues: repository._count.issueMirrors,
        importedProjects: repository._count.issueProjectMirrors,
        pendingOperations: pending.get(repository.id) ?? 0,
        ...(progress?.lastSyncedAt
          ? { lastSyncedAt: progress.lastSyncedAt.toISOString() }
          : {}),
        ...(progress?.lastError ? { lastError: progress.lastError } : {}),
      };
    });
    return gitHubIssueSyncStatusSchema.parse({
      settings: {
        enabled,
        mirrorProjects: true,
        statusMappings: gitHubIssueStatusMappingsSchema.parse(
          configuration?.statusMappings ?? []
        ),
        ...(configuration?.projectTeamId
          ? { projectTeamId: configuration.projectTeamId }
          : {}),
      },
      state: overallState(
        enabled,
        rows.map((row) => row.state)
      ),
      repositories: rows,
    });
  },

  async configure(
    organizationId: string,
    actorId: string,
    settings: GitHubIssueSyncSettings
  ): Promise<Result<GitHubIssueSyncStatus>> {
    const configured = await withDb.tx(async (db) => {
      if (!(await settingsAreValid(organizationId, settings))) {
        return false;
      }
      await db.gitHubIssueSyncConfig.upsert({
        select: { organizationId: true },
        where: { organizationId },
        create: {
          organizationId,
          enabled: settings.enabled,
          ...(settings.statusMappings
            ? { statusMappings: settings.statusMappings }
            : {}),
          configuredById: actorId,
          ...(settings.projectTeamId
            ? { projectTeamId: settings.projectTeamId }
            : {}),
        },
        update: {
          enabled: settings.enabled,
          ...(settings.statusMappings
            ? { statusMappings: settings.statusMappings }
            : {}),
          configuredById: actorId,
          ...(settings.projectTeamId
            ? { projectTeamId: settings.projectTeamId }
            : {}),
        },
      });
      if (settings.enabled) {
        await enqueueRepositoryInventory(db, organizationId);
        if (settings.statusMappings) {
          await githubIssueStatusMappingWorker.refresh(organizationId);
        }
      }
      return true;
    });
    if (!configured) {
      return Result.err(Status.BadRequest);
    }
    return Result.ok(await this.read(organizationId));
  },

  enrollRepositories(organizationId: string) {
    return withDb.tx(async (db) => {
      const configuration = await db.gitHubIssueSyncConfig.findUnique({
        where: { organizationId },
        select: { enabled: true },
      });
      if (configuration?.enabled) {
        await enqueueRepositoryInventory(db, organizationId);
      }
      return configuration?.enabled ?? false;
    });
  },

  async retry(organizationId: string) {
    await withDb.tx(async (db) => {
      const configuration = await db.gitHubIssueSyncConfig.findUnique({
        where: { organizationId },
      });
      if (configuration?.enabled) {
        await db.gitHubSyncRequest.updateMany({
          where: { organizationId, claimedAt: null },
          data: { nextAttemptAt: new Date(), lastError: null },
        });
        await enqueueRepositoryInventory(db, organizationId);
      }
    });
    return this.read(organizationId);
  },
};

async function enqueueRepositoryInventory(
  db: Prisma.TransactionClient,
  organizationId: string
) {
  const installation = await db.gitHubInstallation.findFirst({
    where: { organizationId, status: GitHubInstallationStatus.ACTIVE },
    select: { id: true },
  });
  if (installation) {
    await db.gitHubSyncRequest.upsert({
      select: { id: true },
      where: {
        organizationId_operationKey: {
          organizationId,
          operationKey: `project-inventory:${installation.id}`,
        },
      },
      create: {
        organizationId,
        operationKey: `project-inventory:${installation.id}`,
        subjectKey: `installation:${installation.id}`,
        kind: GitHubSyncWorkKind.ProjectInventory,
        payload: { installationId: installation.id },
      },
      update: {},
    });
  }
  const repositories = await db.gitHubInstallationRepository.findMany({
    where: {
      removedAt: null,
      installation: { organizationId, status: GitHubInstallationStatus.ACTIVE },
    },
    select: { id: true },
  });
  await db.gitHubIssueSyncRepository.createMany({
    data: repositories.map((repository) => ({
      repositoryId: repository.id,
      organizationId,
    })),
    skipDuplicates: true,
  });
  await db.gitHubSyncRequest.createMany({
    data: repositories.map((repository) => ({
      id: v7(),
      organizationId,
      subjectKey: repository.id,
      operationKey: `inventory:${repository.id}`,
      kind: GitHubSyncWorkKind.Repository,
      payload: { repositoryId: repository.id },
    })),
    skipDuplicates: true,
  });
}

function overallState(enabled: boolean, states: string[]) {
  if (!enabled) {
    return GitHubIssueSyncState.Disabled;
  }
  if (!states.length) {
    return GitHubIssueSyncState.Unavailable;
  }
  for (const state of [
    GitHubIssueSyncState.Conflict,
    GitHubIssueSyncState.Failed,
    GitHubIssueSyncState.Unavailable,
    GitHubIssueSyncState.Syncing,
    GitHubIssueSyncState.Pending,
  ]) {
    if (states.includes(state)) {
      return state;
    }
  }
  return GitHubIssueSyncState.Current;
}

async function settingsAreValid(
  organizationId: string,
  settings: GitHubIssueSyncSettings
) {
  if (
    settings.statusMappings &&
    !(await githubIssueStatusMappingService.validate(
      organizationId,
      settings.statusMappings
    ))
  ) {
    return false;
  }
  if (settings.projectTeamId) {
    const team = await withDb((db) =>
      db.team.findFirst({
        where: { id: settings.projectTeamId, organizationId },
        select: { id: true },
      })
    );
    return Boolean(team);
  }
  return true;
}

const outboundKinds = [
  GitHubSyncWorkKind.CreateIssue,
  GitHubSyncWorkKind.PublishIssue,
  GitHubSyncWorkKind.PublishProject,
  GitHubSyncWorkKind.PublishComment,
  GitHubSyncWorkKind.PublishIssueMetadata,
  GitHubSyncWorkKind.PublishClosingPullRequest,
  GitHubSyncWorkKind.NativeFieldMutation,
  GitHubSyncWorkKind.NativeProjectMembership,
];
