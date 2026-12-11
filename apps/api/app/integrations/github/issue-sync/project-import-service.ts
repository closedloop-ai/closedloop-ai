import { GitHubIssueSyncState } from "@repo/api/src/types/github-issue-sync";
import { ProjectStatus } from "@repo/api/src/types/project";
import { GitHubInstallationStatus, Prisma, withDb } from "@repo/database";
import {
  type GitHubIssueProject,
  type GitHubIssueProjectDetail,
  gitHubIssueProjectDetailSchema,
} from "@repo/github/issue-projects";
import { projectsService } from "@/app/projects/service";
import { chunksOf } from "@/lib/chunks-of";
import { mergeGitHubFields } from "./merge";
import { adoptPendingProjectPublication } from "./pending-publication-adoption";
import { projectSourceStatus } from "./project-publication-service";
import { githubIssueStatusMappingWorker } from "./status-mapping-worker";

export const githubProjectImportService = {
  import(
    organizationId: string,
    repositoryId: string | undefined,
    source: GitHubIssueProject,
    installationId?: string
  ) {
    return withDb.tx(async (db) => {
      const context = await readImportContext(
        db,
        organizationId,
        repositoryId,
        installationId,
        source
      );
      if (!context) {
        return null;
      }
      const { config, installation } = context;
      await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`github-project:${organizationId}:${source.id}`}, 0::bigint))`;
      const pendingPublication = await adoptPendingProjectPublication(
        db,
        organizationId,
        repositoryId,
        source
      );
      const existing = await db.gitHubProjectMirror.findFirst({
        where: { organizationId, host: "github.com", nodeId: source.id },
        include: { project: true, repositories: { select: { id: true } } },
      });
      if (existing && existing.observedAt > new Date(source.updatedAt)) {
        return existing;
      }
      if (existing) {
        await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`github-conflict:${organizationId}:project:${existing.projectId}`},0::bigint))`;
      }
      const incoming = pendingPublication ?? {
        name: source.title,
        description: source.shortDescription ?? "",
        status: projectSourceStatus(source.closed, existing?.project.status),
      };
      const reconciliation = existing
        ? mergeGitHubFields(
            existing.confirmed as Prisma.JsonObject,
            {
              name: existing.project.name,
              description: existing.project.description ?? "",
              status: existing.project.status,
            },
            incoming
          )
        : { merged: incoming, conflicts: {} };
      const repositoryIds = await sourceRepositoryIds(
        db,
        organizationId,
        source
      );
      const projectId = await writeNativeProject(
        db,
        organizationId,
        repositoryIds,
        config.configuredById,
        config.projectTeamId,
        existing?.projectId,
        reconciliation.merged
      );
      if (!projectId) {
        return null;
      }
      const detail = gitHubIssueProjectDetailSchema.safeParse(source);
      const complete =
        detail.success &&
        !detail.data.fields.pageInfo.hasNextPage &&
        !detail.data.items.pageInfo.hasNextPage &&
        completeItemValues(detail.data);
      const confirmed = confirmedProjectFields(
        incoming,
        existing?.confirmed,
        reconciliation.conflicts
      );
      const conflict = Object.keys(reconciliation.conflicts).length > 0;
      const data = {
        projectId,
        installationId: installation.id,
        ownerId: source.owner.id,
        url: source.url,
        source: JSON.parse(JSON.stringify(source)),
        confirmed,
        observedAt: new Date(source.updatedAt),
        state: projectMirrorState(
          conflict,
          complete,
          Boolean(pendingPublication)
        ),
        conflict: conflict ? reconciliation.conflicts : Prisma.DbNull,
        repositories: { set: repositoryIds.map((id) => ({ id })) },
      };
      const mirror = await db.gitHubProjectMirror.upsert({
        where: {
          organizationId_host_nodeId: {
            organizationId,
            host: "github.com",
            nodeId: source.id,
          },
        },
        create: {
          ...data,
          repositories: { connect: repositoryIds.map((id) => ({ id })) },
          organizationId,
          host: "github.com",
          nodeId: source.id,
        },
        update: data,
      });
      if (complete) {
        await githubIssueStatusMappingWorker.refresh(organizationId, projectId);
        await replaceProjectIssueLinks(
          db,
          organizationId,
          mirror.id,
          detail.data
        );
      }
      return mirror;
    });
  },
};

function zProjectStatus(value: unknown) {
  for (const status of Object.values(ProjectStatus)) {
    if (value === status) {
      return status;
    }
  }
  throw new Error("Invalid native Project status");
}

function projectMirrorState(
  conflict: boolean,
  complete: boolean,
  pending: boolean
) {
  if (pending) {
    return GitHubIssueSyncState.Pending;
  }
  if (conflict) {
    return GitHubIssueSyncState.Conflict;
  }
  if (complete) {
    return GitHubIssueSyncState.Current;
  }
  return GitHubIssueSyncState.Syncing;
}

function confirmedProjectFields(
  incoming: Prisma.JsonObject,
  base: Prisma.JsonValue | undefined,
  conflicts: Prisma.JsonObject
) {
  const confirmed = { ...incoming };
  if (base && typeof base === "object" && !Array.isArray(base)) {
    for (const field of Object.keys(conflicts)) {
      if (Object.hasOwn(base, field)) {
        confirmed[field] = base[field];
      }
    }
  }
  return confirmed;
}

async function replaceProjectIssueLinks(
  tx: Prisma.TransactionClient,
  organizationId: string,
  mirrorId: string,
  source: GitHubIssueProjectDetail
) {
  const issueNodeIds = source.items.nodes.flatMap((item) => {
    if (item.content?.__typename === "Issue" && item.content.id) {
      return [item.content.id];
    }
    return [];
  });
  const issues: { id: string }[] = [];
  for (const ids of chunksOf(issueNodeIds, 500)) {
    issues.push(
      ...(await tx.gitHubIssueMirror.findMany({
        where: { organizationId, host: "github.com", nodeId: { in: ids } },
        select: { id: true },
      }))
    );
  }
  await tx.gitHubProjectMirror.update({
    select: { id: true },
    where: { id: mirrorId, organizationId },
    data: { issues: { set: issues } },
  });
}

function completeItemValues(source: GitHubIssueProjectDetail) {
  return source.items.nodes.every((item) => {
    const values = gitHubIssueProjectDetailSchema.shape.fields.safeParse(
      item.fieldValues
    );
    return values.success && !values.data.pageInfo.hasNextPage;
  });
}

async function writeNativeProject(
  db: Prisma.TransactionClient,
  organizationId: string,
  repositoryIds: string[],
  actorId: string,
  projectTeamId: string | null,
  projectId: string | undefined,
  merged: Prisma.JsonObject
) {
  const incoming = {
    name: String(merged.name),
    description: String(merged.description),
    status: zProjectStatus(merged.status),
  };
  if (projectId) {
    await db.project.updateMany({
      where: { id: projectId, organizationId },
      data: incoming,
    });
    return projectId;
  }
  const teams = await db.teamRepository.findMany({
    where: {
      installationRepositoryId: { in: repositoryIds },
      team: { organizationId },
    },
    select: { teamId: true },
  });
  if (!teams.length && projectTeamId) {
    const selected = await db.team.findFirst({
      where: { id: projectTeamId, organizationId },
      select: { id: true },
    });
    if (selected) {
      teams.push({ teamId: selected.id });
    }
  }
  if (!teams.length) {
    return null;
  }
  const created = await projectsService.create(organizationId, actorId, {
    ...incoming,
    teamIds: teams.map((team) => team.teamId),
  });
  return created.ok ? created.value.id : null;
}

async function sourceRepositoryIds(
  db: Prisma.TransactionClient,
  organizationId: string,
  source: GitHubIssueProject
) {
  const detail = gitHubIssueProjectDetailSchema.safeParse(source);
  if (!detail.success) {
    return [];
  }
  const names = new Set(
    detail.data.repositories?.nodes.map((repo) =>
      repo.nameWithOwner.toLowerCase()
    ) ?? []
  );
  for (const item of detail.data.items.nodes) {
    const content = item.content;
    const repository = content?.repository;
    if (
      repository &&
      typeof repository === "object" &&
      !Array.isArray(repository) &&
      typeof repository.nameWithOwner === "string"
    ) {
      names.add(repository.nameWithOwner.toLowerCase());
    }
  }
  if (!names.size) {
    return [];
  }
  const rows = await db.gitHubInstallationRepository.findMany({
    where: {
      fullName: { in: [...names], mode: "insensitive" },
      removedAt: null,
      installation: { organizationId, status: GitHubInstallationStatus.ACTIVE },
    },
    select: { id: true },
  });
  return rows.map((row) => row.id);
}

async function readImportContext(
  db: Prisma.TransactionClient,
  organizationId: string,
  repositoryId: string | undefined,
  installationId: string | undefined,
  source: GitHubIssueProject
) {
  const config = await db.gitHubIssueSyncConfig.findUnique({
    where: { organizationId },
  });
  const repository = repositoryId
    ? await db.gitHubInstallationRepository.findFirst({
        where: {
          id: repositoryId,
          removedAt: null,
          installation: {
            organizationId,
            status: GitHubInstallationStatus.ACTIVE,
          },
        },
        select: { id: true, installationId: true },
      })
    : null;
  if (!(repository || installationId)) {
    return null;
  }
  const installation = await db.gitHubInstallation.findFirst({
    where: {
      id: repository?.installationId ?? installationId,
      organizationId,
      status: GitHubInstallationStatus.ACTIVE,
    },
  });
  if (
    !(
      config?.enabled &&
      installation &&
      (repository ||
        source.owner.login?.toLowerCase() ===
          installation.accountLogin.toLowerCase())
    )
  ) {
    return null;
  }
  return { config, installation };
}
