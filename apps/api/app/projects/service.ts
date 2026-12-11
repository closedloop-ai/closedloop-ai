import type { JsonObject } from "@repo/api/src/types/common";
import { isTerminalStatusForSubtype } from "@repo/api/src/types/document";
import { gitHubProjectSourceSchema } from "@repo/api/src/types/github-issue-sync";
import { NotificationActorKind } from "@repo/api/src/types/notification";
import {
  type CreateProjectInput,
  MAX_PROJECT_TEAMS,
  PROJECT_COMPLETION_ARTIFACT_TYPE,
  PROJECT_TEAM_CAP_MESSAGE,
  ProjectStatus,
  type ProjectWithDetails,
  type UpdateProjectInput,
} from "@repo/api/src/types/project";
import { Result, Status } from "@repo/api/src/types/result";
import { SearchEntityType } from "@repo/api/src/types/search-entity-kind";
import { SlugPrefix } from "@repo/api/src/types/slug-prefix";
import { Prisma, type Project as PrismaProject, withDb } from "@repo/database";
import { waitUntil } from "@vercel/functions";
import type { FavoriteWrite } from "@/app/artifacts/favorites-service";
import { githubProjectMutationService } from "@/app/integrations/github/issue-sync/project-mutation-service";
import {
  projectProjection,
  searchIndexService,
} from "@/app/search/search-index-service";
import {
  mapTagRelations,
  TAG_RELATION_INCLUDE,
} from "@/app/tags/tag-projection-select";
import { sourceVisibleProjectWhere } from "@/lib/github/source-access";
import { fieldsThatMoved } from "@/lib/operation-receipts/changed-fields";
import { dispatchOwnershipNotification } from "@/lib/ownership-notifications";
import {
  type RecordWriteInTransaction,
  writeInShape,
} from "@/lib/record-write-in-transaction";
import { generateSlug } from "@/lib/slug-generator";
import {
  isUserInOrganization,
  orgCheckedUserSelect,
  projectAssigneeInOrganization,
  USER_NOT_IN_ORGANIZATION_MESSAGE,
} from "@/lib/user-org-membership";
import { projectUpdatedWindow } from "./project-list-window";
import {
  PROJECT_TEAMS_CHANGED_FIELD,
  PROJECT_UPDATE_FIELDS,
  PROJECT_UPDATE_SELECT,
} from "./project-update-receipt";
import {
  type ProjectBeforeImage,
  type ProjectUpdateConflict,
  staleProjectField,
} from "./stale-project-field";

export const projectsService = {
  async findByOrganization(
    organizationId: string,
    options?: ProjectListOptions
  ): Promise<ProjectWithDetails[]> {
    const statusFilter = buildProjectStatusFilter(options);
    const projects = await withDb((db) =>
      db.project.findMany({
        where: {
          organizationId,
          AND: [sourceVisibleProjectWhere(organizationId)],
          ...(statusFilter ? { status: statusFilter } : {}),
          ...projectUpdatedWindow(options?.updatedWithinDays),
        },
        include: PROJECT_DETAIL_INCLUDE,
        orderBy: [{ sortOrder: "asc" }, { createdAt: "desc" }, { id: "asc" }],
        ...(options?.limit && { take: options.limit }),
      })
    );
    return projects.map((p) => toProjectWithDetails(p));
  },

  async findByTeam(
    teamId: string,
    organizationId: string,
    options?: ProjectListOptions
  ): Promise<ProjectWithDetails[]> {
    const statusFilter = buildProjectStatusFilter(options);
    const projects = await withDb((db) =>
      db.project.findMany({
        where: {
          organizationId,
          AND: [sourceVisibleProjectWhere(organizationId)],
          teams: {
            some: { teamId },
          },
          ...(statusFilter ? { status: statusFilter } : {}),
          ...projectUpdatedWindow(options?.updatedWithinDays),
        },
        include: PROJECT_DETAIL_INCLUDE,
        orderBy: [{ sortOrder: "asc" }, { updatedAt: "desc" }, { id: "asc" }],
        ...(options?.limit && { take: options.limit }),
      })
    );
    return projects.map((p) => toProjectWithDetails(p));
  },

  async findById(
    id: string,
    organizationId: string
  ): Promise<ProjectWithDetails | null> {
    const project = await withDb((db) =>
      db.project.findUnique({
        where: {
          id,
          organizationId,
          AND: [sourceVisibleProjectWhere(organizationId)],
        },
        include: PROJECT_DETAIL_INCLUDE,
      })
    );
    return project ? toProjectWithDetails(project) : null;
  },

  async findBySlug(
    slug: string,
    organizationId: string
  ): Promise<ProjectWithDetails | null> {
    const project = await withDb((db) =>
      db.project.findUnique({
        where: {
          organizationId_slug: { organizationId, slug },
          AND: [sourceVisibleProjectWhere(organizationId)],
        },
        include: PROJECT_DETAIL_INCLUDE,
      })
    );
    return project ? toProjectWithDetails(project) : null;
  },

  async create(
    organizationId: string,
    userId: string,
    input: CreateProjectInput,
    recordCreated?: RecordWriteInTransaction<PrismaProject>,
    actorKind: NotificationActorKind = NotificationActorKind.User
  ): Promise<Result<PrismaProject, ProjectWriteError>> {
    const { teamIds, ...projectData } = input;
    if (!(await isAssignableInOrg(projectData.assigneeId, organizationId))) {
      return Result.err(ASSIGNEE_NOT_IN_ORGANIZATION);
    }

    const slug = await generateSlug(organizationId, SlugPrefix.Project);

    const created = await withDb
      .tx(async (tx) => {
        const project = await tx.project.create({
          data: {
            ...projectData,
            organizationId,
            slug,
            createdById: userId,
          },
        });

        const resolvedTeamIds = await resolveOrgTeamIds(
          tx,
          teamIds,
          organizationId
        );

        await tx.projectTeam.createMany({
          data: resolvedTeamIds.map((teamId) => ({
            projectId: project.id,
            teamId,
          })),
          skipDuplicates: true,
        });

        await recordCreated?.(tx, project);
        return project;
      })
      .then((project) => {
        dispatchOwnershipNotification({
          organizationId,
          projectId: project.id,
          previousAssigneeId: null,
          assigneeId: project.assigneeId,
          actorId: userId,
          actorKind,
          isCreate: true,
        });
        indexProjectProjection(project, teamIds[0]);
        return project;
      });
    return Result.ok(created);
  },

  async update(
    id: string,
    organizationId: string,
    input: Omit<UpdateProjectInput, "id">,
    recordUpdated?: RecordWriteInTransaction<UpdatedProjectWrite>,
    actorId?: string
  ): Promise<
    Result<UpdatedProject, ProjectWriteError | ProjectUpdateConflict>
  > {
    const {
      teamIds,
      expectedName: _expectedName,
      expectedDescription: _expectedDescription,
      expectedStatus: _expectedStatus,
      expectedPriority: _expectedPriority,
      expectedAssigneeId: _expectedAssigneeId,
      ...projectData
    } = input;
    if (!(await isAssignableInOrg(projectData.assigneeId, organizationId))) {
      return Result.err(ASSIGNEE_NOT_IN_ORGANIZATION);
    }

    const written = await withDb.tx(
      async (tx): Promise<Result<UpdatedProject, ProjectUpdateConflict>> => {
        const locked = await tx.$queryRaw<ProjectBeforeImage[]>`
          SELECT "status", "priority", "name", "description", "assignee_id" AS "assigneeId"
            FROM "projects"
           WHERE "id" = ${id}::uuid
             AND "organization_id" = ${organizationId}::uuid
           FOR UPDATE`;
        const previous = locked[0] ?? null;
        const stale = previous && staleProjectField(id, previous, input);
        if (stale) {
          return Result.err(stale);
        }
        const outcome: Result<UpdatedProject, ProjectUpdateConflict> =
          await writeInShape(recordUpdated, {
            unrecorded: async () => {
              const project = await tx.project.update({
                where: { id, organizationId },
                data: projectData,
              });

              if (project && teamIds !== undefined) {
                const resolvedTeamIds = await resolveOrgTeamIds(
                  tx,
                  teamIds,
                  organizationId
                );

                await tx.projectTeam.deleteMany({ where: { projectId: id } });

                if (resolvedTeamIds.length > 0) {
                  await tx.projectTeam.createMany({
                    data: resolvedTeamIds.map((teamId) => ({
                      projectId: id,
                      teamId,
                    })),
                    skipDuplicates: true,
                  });
                }
              }

              return Result.ok({ project, previous });
            },
            recorded: async (record) => {
              const before = await tx.project.findFirst({
                where: { id, organizationId },
                select: PROJECT_UPDATE_SELECT,
              });
              const project = await tx.project.update({
                where: { id, organizationId },
                data: projectData,
              });
              const teamsChanged =
                teamIds !== undefined &&
                (await replaceProjectTeams(tx, id, teamIds, organizationId));
              const changedFields = [
                ...(before
                  ? fieldsThatMoved(
                      PROJECT_UPDATE_FIELDS,
                      projectData,
                      before,
                      project
                    )
                  : []),
                ...(teamsChanged ? [PROJECT_TEAMS_CHANGED_FIELD] : []),
              ];
              await record(tx, { project, previous, changedFields });
              return Result.ok({ project, previous });
            },
          });
        if (outcome.ok && actorId) {
          await githubProjectMutationService.enqueue(
            organizationId,
            id,
            actorId
          );
        }
        return outcome;
      }
    );
    if (written.ok) {
      const teamId = teamIds === undefined ? undefined : (teamIds[0] ?? null);
      indexProjectProjection(written.value.project, teamId);
    }
    return written;
  },

  delete(
    id: string,
    organizationId: string,
    recordDeleted?: RecordWriteInTransaction<{ projectId: string }>
  ) {
    return withDb
      .tx(async (tx) => {
        await tx.projectTeam.deleteMany({ where: { projectId: id } });
        const project = await tx.project.delete({
          where: { id, organizationId },
        });
        await recordDeleted?.(tx, { projectId: id });
        return project;
      })
      .then((project) => {
        searchIndexService.removeAfterCommit({
          organizationId,
          entityType: SearchEntityType.Project,
          entityId: id,
        });
        return project;
      });
  },

  reorder(projectIds: string[], organizationId: string): Promise<string[]> {
    if (projectIds.length === 0) {
      return Promise.resolve([]);
    }

    const uniqueIds = [...new Set(projectIds)];

    return withDb.tx(async (tx) => {
      const projects = await tx.project.findMany({
        where: {
          id: { in: uniqueIds },
          organizationId,
        },
        select: { id: true },
      });

      if (projects.length !== uniqueIds.length) {
        const foundIds = new Set(projects.map((p) => p.id));
        const missingIds = uniqueIds.filter((id) => !foundIds.has(id));
        throw new Error(
          `Invalid project IDs: ${missingIds.join(", ")} not found in organization`
        );
      }

      const valueRows = uniqueIds.map(
        (id, index) => Prisma.sql`(${id}::uuid, ${index}::int)`
      );
      await tx.$executeRaw(Prisma.sql`
        UPDATE "projects"
        SET "sort_order" = data.new_order
        FROM (VALUES ${Prisma.join(valueRows)}) AS data(id, new_order)
        WHERE "projects"."id" = data.id
          AND "projects"."organization_id" = ${organizationId}::uuid
      `);

      return uniqueIds;
    });
  },

  addFavorite(
    projectId: string,
    userId: string,
    organizationId: string,
    recordWrite?: RecordWriteInTransaction<FavoriteWrite>
  ) {
    return writeInShape(recordWrite, {
      unrecorded: () =>
        withDb(async (db) => {
          const project = await db.project.findUnique({
            where: { id: projectId, organizationId },
            select: { id: true },
          });
          if (!project) {
            return null;
          }
          await db.favoriteProject.upsert({
            where: { userId_projectId: { userId, projectId } },
            create: { userId, projectId },
            update: {},
            select: { id: true },
          });
          return { favorited: true };
        }),
      recorded: (record) =>
        withDb.tx(async (tx) => {
          const project = await tx.project.findUnique({
            where: { id: projectId, organizationId },
            select: { id: true },
          });
          if (!project) {
            return null;
          }
          const { count } = await tx.favoriteProject.createMany({
            data: [{ userId, projectId }],
            skipDuplicates: true,
          });
          await record(tx, { favorited: true, changed: count > 0 });
          return { favorited: true };
        }),
    });
  },

  removeFavorite(
    projectId: string,
    userId: string,
    organizationId: string,
    recordWrite?: RecordWriteInTransaction<FavoriteWrite>
  ) {
    return writeInShape(recordWrite, {
      unrecorded: () =>
        withDb(async (db) => {
          const project = await db.project.findUnique({
            where: { id: projectId, organizationId },
            select: { id: true },
          });
          if (!project) {
            return null;
          }
          await db.favoriteProject.deleteMany({
            where: { userId, projectId },
          });
          return { favorited: false };
        }),
      recorded: (record) =>
        withDb.tx(async (tx) => {
          const project = await tx.project.findUnique({
            where: { id: projectId, organizationId },
            select: { id: true },
          });
          if (!project) {
            return null;
          }
          const { count } = await tx.favoriteProject.deleteMany({
            where: { userId, projectId },
          });
          await record(tx, { favorited: false, changed: count > 0 });
          return { favorited: false };
        }),
    });
  },

  async findFavoritesByUser(
    userId: string,
    organizationId: string
  ): Promise<ProjectWithDetails[]> {
    const favorites = await withDb((db) =>
      db.favoriteProject.findMany({
        where: {
          userId,
          project: {
            organizationId,
            AND: [sourceVisibleProjectWhere(organizationId)],
            status: { not: ProjectStatus.Archived },
          },
        },
        orderBy: [{ createdAt: "desc" }, { id: "asc" }],
        include: {
          project: {
            include: PROJECT_DETAIL_INCLUDE,
          },
        },
      })
    );
    return favorites.map((f) => toProjectWithDetails(f.project));
  },

  calculateStatus(
    artifacts: Array<{ status: string; subtype: string | null }>
  ): number | null {
    if (artifacts.length === 0) {
      return null;
    }

    const completedCount = artifacts.filter((a) =>
      isTerminalStatusForSubtype(a.subtype, a.status)
    ).length;

    if (completedCount === artifacts.length) {
      return 100;
    }
    if (completedCount === 0) {
      return 0;
    }
    return Math.min(99, Math.round((completedCount * 100) / artifacts.length));
  },

  clearRepositorySettingsForOrganization(
    organizationId: string
  ): Promise<number> {
    return withDb.tx(async (tx) => {
      const projects = await tx.project.findMany({
        where: { organizationId },
        select: { id: true, settings: true },
      });
      let cleared = 0;
      for (const project of projects) {
        const current = (project.settings ?? {}) as Record<string, unknown>;
        if (!("repositoryOverrides" in current)) {
          continue;
        }
        const { repositoryOverrides, ...rest } = current;
        await tx.project.update({
          where: { id: project.id },
          data: { settings: rest as Prisma.InputJsonValue },
          select: { id: true },
        });
        cleared++;
      }
      return cleared;
    });
  },
};

type ProjectListOptions = {
  limit?: number;
  status?: ProjectStatus[];
  excludeStatus?: ProjectStatus[];
  updatedWithinDays?: number;
};

const PROJECT_DETAIL_INCLUDE = {
  githubProjectMirror: {
    select: { host: true, nodeId: true, ownerId: true, url: true, state: true },
  },
  assignee: orgCheckedUserSelect,
  teams: {
    include: {
      team: {
        select: {
          id: true,
          name: true,
        },
      },
    },
  },
  artifacts: {
    where: { type: PROJECT_COMPLETION_ARTIFACT_TYPE },
    select: { status: true, subtype: true },
  },
  tagProjects: {
    include: TAG_RELATION_INCLUDE,
  },
} as const;

type ProjectFromDb = Prisma.ProjectGetPayload<{
  include: typeof PROJECT_DETAIL_INCLUDE;
}>;

function toProjectWithDetails(project: ProjectFromDb): ProjectWithDetails {
  const { githubProjectMirror, ...nativeProject } = project;
  const assignee = projectAssigneeInOrganization(project, project.assignee);
  return {
    ...nativeProject,
    ...(githubProjectMirror
      ? {
          githubSource: gitHubProjectSourceSchema.parse({
            host: githubProjectMirror.host,
            nodeId: githubProjectMirror.nodeId,
            projectId: project.id,
            ownerId: githubProjectMirror.ownerId,
            url: githubProjectMirror.url,
            state: githubProjectMirror.state,
          }),
        }
      : {}),
    settings: project.settings as JsonObject,
    assigneeId: assignee?.id ?? null,
    assignee: assignee ?? undefined,
    ...toCompletionFields(projectsService.calculateStatus(project.artifacts)),
    teams: project.teams.map((pt) => ({
      id: pt.team.id,
      name: pt.team.name,
    })),
    tags: mapTagRelations(project.tagProjects ?? []),
  };
}

function toCompletionFields(
  status: number | null
): Pick<
  ProjectWithDetails,
  "completionPercentage" | "completionPopulationEmpty"
> {
  if (status === null) {
    return { completionPercentage: 0, completionPopulationEmpty: true };
  }
  return { completionPercentage: status };
}

function buildProjectStatusFilter(
  options?: ProjectListOptions
): Prisma.EnumProjectStatusFilter | undefined {
  const hasStatus = (options?.status?.length ?? 0) > 0;
  const hasExcludeStatus = (options?.excludeStatus?.length ?? 0) > 0;
  if (!(hasStatus || hasExcludeStatus)) {
    return undefined;
  }

  return {
    ...(hasStatus
      ? {
          in: options?.status,
        }
      : {}),
    ...(hasExcludeStatus
      ? {
          notIn: options?.excludeStatus,
        }
      : {}),
  };
}

function indexProjectProjection(
  project: PrismaProject,
  teamId: string | null | undefined
): void {
  const index = (resolvedTeamId: string | null) =>
    searchIndexService.indexAfterCommit(
      projectProjection({
        id: project.id,
        organizationId: project.organizationId,
        name: project.name,
        slug: project.slug,
        teamId: resolvedTeamId,
        description: project.description,
        assigneeId: project.assigneeId,
        status: project.status,
        priority: project.priority,
        updatedAt: project.updatedAt,
      })
    );

  if (teamId !== undefined) {
    index(teamId);
    return;
  }

  waitUntil(
    firstProjectTeamId(project.id)
      .catch(() => null)
      .then((resolvedTeamId) => index(resolvedTeamId))
  );
}

function firstProjectTeamId(projectId: string): Promise<string | null> {
  return withDb(async (db) => {
    const membership = await db.projectTeam.findFirst({
      where: { projectId },
      select: { teamId: true },
    });
    return membership?.teamId ?? null;
  });
}

export const InvalidProjectTeamsReason = {
  OverCap: "over_cap",
  Unresolved: "unresolved",
} as const;
export type InvalidProjectTeamsReason =
  (typeof InvalidProjectTeamsReason)[keyof typeof InvalidProjectTeamsReason];

export class InvalidProjectTeamsError extends Error {
  readonly reason: InvalidProjectTeamsReason;

  constructor(message: string, reason: InvalidProjectTeamsReason) {
    super(message);
    this.name = "InvalidProjectTeamsError";
    this.reason = reason;
  }
}

async function resolveOrgTeamIds(
  tx: Prisma.TransactionClient,
  teamIds: string[],
  organizationId: string
): Promise<string[]> {
  if (teamIds.length > MAX_PROJECT_TEAMS) {
    throw new InvalidProjectTeamsError(
      PROJECT_TEAM_CAP_MESSAGE,
      InvalidProjectTeamsReason.OverCap
    );
  }

  const uniqueTeamIds = [...new Set(teamIds)];
  if (uniqueTeamIds.length === 0) {
    return uniqueTeamIds;
  }

  const teams = await tx.team.findMany({
    where: { id: { in: uniqueTeamIds }, organizationId },
    select: { id: true },
  });

  if (teams.length !== uniqueTeamIds.length) {
    throw new InvalidProjectTeamsError(
      "One or more teams were not found in this organization.",
      InvalidProjectTeamsReason.Unresolved
    );
  }

  return uniqueTeamIds;
}

type ProjectWriteError = {
  status: typeof Status.BadRequest;
  message: string;
};

const ASSIGNEE_NOT_IN_ORGANIZATION: ProjectWriteError = {
  status: Status.BadRequest,
  message: USER_NOT_IN_ORGANIZATION_MESSAGE,
};

type UpdatedProject = {
  project: PrismaProject;
  previous: ProjectBeforeImage | null;
};

type UpdatedProjectWrite = UpdatedProject & {
  changedFields: string[];
};

async function isAssignableInOrg(
  assigneeId: string | null | undefined,
  organizationId: string
): Promise<boolean> {
  if (!assigneeId) {
    return true;
  }
  return await withDb((db) =>
    isUserInOrganization(db, assigneeId, organizationId)
  );
}

async function replaceProjectTeams(
  tx: Prisma.TransactionClient,
  projectId: string,
  teamIds: string[],
  organizationId: string
): Promise<boolean> {
  const resolvedTeamIds = await resolveOrgTeamIds(tx, teamIds, organizationId);
  const current = await tx.projectTeam.findMany({
    where: { projectId },
    select: { teamId: true },
  });
  await tx.projectTeam.deleteMany({ where: { projectId } });
  if (resolvedTeamIds.length > 0) {
    await tx.projectTeam.createMany({
      data: resolvedTeamIds.map((teamId) => ({ projectId, teamId })),
      skipDuplicates: true,
    });
  }
  const before = new Set(current.map((row) => row.teamId));
  const after = new Set(resolvedTeamIds);
  return before.size !== after.size || [...after].some((id) => !before.has(id));
}
